import type { Exchanges } from '../messaging/exchanges'
import { historyDelta, type History } from './delta'
import { type Context, Hono } from 'hono'
import type { AuthBindings } from '../auth/auth'
import { validator } from 'hono/validator'
import {
  attachmentFiles,
  storedFile,
  splitAttachments,
  imageExtensionPattern,
  imageFile,
  messageAttachments,
  referencedPaths,
  withAttachments,
} from './attachments'
import { deleteEnvFile, EnvFileError, readEnvFile, readEnvValue, writeEnvFile } from './env-file'
import { generatedImageFile } from './generated-images'
import { linkedFileResponse, zippedFolder } from './linked-files'
import { withMentionedFiles } from './mentioned-files'
import { commitDiff, commitHashPattern, commitSummary } from './commits'
import { workspacePage, type PagePreviews } from './page-previews'
import type { PullRequests } from './pull-request'
import { workspaceFile } from './workspace-files'
import { workspaceDiff, workspaceFiles } from './workspace-tree'
import type { agentSelector, workspaceSelector } from '../projects/routes'
import type { HistoryEvents } from './events'
import { Compactions } from './compaction'
import type { MessageQueues } from './queue'
import type { ScheduledMessages } from './scheduled'
import type { DelegationReservations } from '../messaging/delegation-reservations'
import { maxScheduleAheadMs } from '../../shared/scheduled'
import type { EnvEntry } from '../../shared/env-file'
import { isShellCommand } from '../../shared/shell-command'
import { isSlashCommand, plainTextHint } from '../../shared/slash-command'
import type { listThreads, readConversation } from './history'
import type { sendQueuedNow, sendMessage, stopMessage, trustFolder } from '../terminal/messages'
import { NotInstalledError } from '../terminal/installation'
import { repositoryRoot } from '../projects/repositories'
import { uuidPattern } from '../uuid'
import { providers } from '../providers/providers'
import { providerLabels } from '../../shared/project'

async function imageResponse(file: Bun.BunFile | null) {
  if (!file || !(await file.exists())) return null
  return new Response(file, {
    headers: { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' },
  })
}

const envPathValidator = validator('query', ({ path }, c) =>
  typeof path === 'string' && path
    ? { path }
    : c.json({ error: 'ファイルを指定してください' }, 400),
)

function isEnvChange(entry: unknown): entry is Required<Pick<EnvEntry, 'key' | 'value'>> {
  const { key, value } = (entry ?? {}) as Record<string, unknown>
  return typeof key === 'string' && typeof value === 'string' && !/[\r\n\0]/.test(value)
}

function envFailure(c: Context, error: unknown) {
  if (error instanceof EnvFileError) return c.json({ error: error.message }, error.status)
  console.error(c.req.path, error)
  return c.json({ error: '.env を操作できません' }, 503)
}

export function conversationRoutes(
  dir: string,
  selectAgent: ReturnType<typeof agentSelector>,
  selectWorkspace: ReturnType<typeof workspaceSelector>,
  {
    events,
    exchanges,
    queues,
    scheduled,
    reservations,
    getHistory,
    send,
    getThreads,
    sendNow,
    stop,
    trust,
    previews,
    pullRequests,
  }: {
    exchanges: Exchanges
    queues: MessageQueues
    scheduled: ScheduledMessages
    reservations: DelegationReservations
    events: HistoryEvents
    getHistory: typeof readConversation
    send: typeof sendMessage
    getThreads: typeof listThreads
    sendNow: typeof sendQueuedNow
    stop: typeof stopMessage
    trust: typeof trustFolder
    previews: PagePreviews
    pullRequests: PullRequests
  },
) {
  const temporaryFiles = new Map<string, Set<string>>()
  const compactions = new Compactions(() => events.changed())

  const interrupting = new Set<string>()

  async function interruptQueue(
    agent: Parameters<typeof getHistory>[0],
    threadPrefix: string,
    timestampMs: number,
  ) {
    if (interrupting.has(agent.id)) return false
    interrupting.add(agent.id)
    try {
      const history = await getHistory(agent, dir)
      if (
        !history ||
        typeof history !== 'object' ||
        history.threadPrefix !== threadPrefix ||
        !history.working ||
        history.blocked ||
        queues.waiting(agent.id, history).at(-1)?.timestampMs !== timestampMs
      )
        return false
      const time = Date.now()
      if (!(await sendNow(agent, threadPrefix))) return false
      const { returnsQueuedTextOnInterrupt, stopLog } = providers[agent.cli]
      if (returnsQueuedTextOnInterrupt) queues.clear(agent.id)
      await stopLog?.record(dir, threadPrefix, time)
      return true
    } finally {
      interrupting.delete(agent.id)
      events.changed()
    }
  }

  async function readHistory(agent: Parameters<typeof getHistory>[0]) {
    try {
      return await getHistory(agent, dir)
    } catch (error) {
      if (error instanceof NotInstalledError) return error
      throw error
    }
  }

  async function read(agent: Parameters<typeof getHistory>[0]) {
    const history = await readHistory(agent)
    if (history instanceof NotInstalledError)
      return {
        tuiNotice: history.message,
        stopped: true,
        switchable: false,
        notInstalled: true,
      }
    if (!history || typeof history !== 'object') temporaryFiles.delete(agent.id)
    if (history === 'stopped')
      return {
        tuiNotice: `TUIで${providerLabels[agent.cli]}を起動してください`,
        stopped: true,
        switchable: false,
      }
    if (history === 'trust')
      return {
        tuiNotice: `このフォルダーを信頼するか${providerLabels[agent.cli]}が確認しています`,
        stopped: false,
        switchable: false,
        trustFolder: agent.cwd,
      }
    if (history === 'trustRepository')
      return {
        tuiNotice: `このリポジトリを信頼するか${providerLabels[agent.cli]}が確認しています`,
        stopped: false,
        switchable: false,
        trustFolder: repositoryRoot(agent.cwd) ?? agent.cwd,
      }
    if (history === 'starting') {
      events.recheckAfterStartup()
      return { starting: true as const }
    }
    if (!history)
      return {
        tuiNotice: providers[agent.cli].tuiNotice,
        stopped: false,
        switchable: providers[agent.cli].startsConversationFromGui,
      }
    await providers[agent.cli].stopLog?.apply(dir, history.threadPrefix, history.messages)
    const stopped = !!history.stopped
    const queued = stopped ? [] : queues.waiting(agent.id, history)
    const display = stopped
      ? { messages: history.messages, compactingSinceMs: undefined }
      : compactions.apply(agent.id, history)
    const temporaryPaths = new Set<string>()
    const messages = await Promise.all(
      display.messages.map((message) =>
        withMentionedFiles(agent, messageAttachments(dir, message), temporaryPaths),
      ),
    )
    if (temporaryPaths.size) temporaryFiles.set(agent.id, temporaryPaths)
    else temporaryFiles.delete(agent.id)
    return {
      ...history,
      compactingSinceMs: display.compactingSinceMs,
      scheduled: scheduled.view(agent.id),
      delegationReservation: reservations.view(agent.id),
      ...exchanges.history(
        agent.id,
        history.sessionId ?? history.threadPrefix,
        messages,
        queued.map((message) => messageAttachments(dir, message)),
      ),
    }
  }

  return new Hono<{ Bindings: AuthBindings }>()
    .get('/conversation/threads', selectAgent, async (c) => {
      try {
        return c.json({ threads: await getThreads(c.env.target!) }, 200)
      } catch (error) {
        console.error(c.req.path, error)
        return c.json({ error: '履歴一覧を取得できません' }, 503)
      }
    })
    .get(
      '/conversation/pull-request',
      selectAgent,
      validator('query', ({ refresh }: { refresh?: string }) => ({ refresh })),
      async (c) => {
        const agent = c.env.target!
        async function readMessages() {
          const history = await getHistory(agent, dir)
          return history && typeof history === 'object' ? history.messages : []
        }
        try {
          const refresh = c.req.valid('query').refresh === '1'
          return c.json(
            { pullRequest: await pullRequests.find(agent.cwd, readMessages, refresh) },
            200,
          )
        } catch {
          return c.json({ error: 'プルリクエストを取得できません' }, 503)
        }
      },
    )
    .get('/conversation/events', selectAgent, (c) => {
      const { session, target } = c.env
      let previous: History | null = null
      let working = false
      return events.subscribe(
        session!,
        c.req.raw.signal,
        async () => {
          try {
            const next = await read(target!)
            working = 'working' in next && next.working
            if ('tuiNotice' in next || 'starting' in next) {
              previous = null
              return next
            }
            if (Bun.deepEquals(previous, next)) return
            const update = historyDelta(previous ?? undefined, next)
            previous = next
            return update
          } catch (error) {
            console.error(c.req.path, error)
            previous = null
            return { error: '会話履歴を取得できません' }
          }
        },
        () => working,
      )
    })
    .post(
      '/conversation/send-now',
      selectAgent,
      validator('json', (body: { threadPrefix: string; timestampMs: number }, c) => {
        if (
          !body?.threadPrefix ||
          typeof body.threadPrefix !== 'string' ||
          !Number.isInteger(body.timestampMs)
        )
          return c.json({ error: '会話を確認してください' }, 400)
        return body
      }),
      async (c) => {
        const agent = c.env.target!
        const { threadPrefix, timestampMs } = c.req.valid('json')
        if (!providers[agent.cli].sendQueuedNowKey)
          return c.json({ error: `${providerLabels[agent.cli]} は作業中に指示を受け取ります` }, 400)
        try {
          if (await interruptQueue(agent, threadPrefix, timestampMs))
            return c.json({ ok: true }, 200)
          return c.json({ error: '中断できませんでした。もう一度お試しください' }, 409)
        } catch (error) {
          console.error(c.req.path, error)
          return c.json({ error: '割り込みを確認できません。TUIを確認してください' }, 503)
        }
      },
    )
    .post('/conversation/trust', selectAgent, async (c) => {
      try {
        if (!(await trust(c.env.target!, events)))
          return c.json({ error: '信頼の確認が見つかりません。TUIで確認してください' }, 409)
        events.changed()
        return c.json({ ok: true as const }, 200)
      } catch (error) {
        console.error(c.req.path, error)
        return c.json({ error: '信頼できませんでした。TUIで確認してください' }, 503)
      }
    })
    .post(
      '/conversation/stop',
      selectAgent,
      validator('json', (body: { threadPrefix: string }, c) => {
        if (typeof body?.threadPrefix !== 'string' || !body.threadPrefix.trim())
          return c.json({ error: '会話を確認してください' }, 400)
        return body
      }),
      async (c) => {
        try {
          const agent = c.env.target!
          const { returnsQueuedTextOnInterrupt, stopLog } = providers[agent.cli]
          const { threadPrefix } = c.req.valid('json')
          const time = Date.now()
          if (interrupting.has(agent.id)) return c.json({ error: '割り込み中です' }, 409)
          const queuedText = returnsQueuedTextOnInterrupt ? queues.joinedText(agent.id) : ''
          const result = await stop(
            agent,
            threadPrefix,
            queuedText,
            compactions.active(agent.id, threadPrefix),
          )
          if (result === 'changed')
            return c.json({ error: 'この会話はすでに処理中ではありません' }, 409)
          if (result !== 'unconfirmed') {
            compactions.stop(agent.id, threadPrefix)
            const { text, ...files } =
              agent.cli === 'claude'
                ? splitAttachments(dir, result.unsent)
                : { text: result.unsent }
            const unsent = result.unsent ? { unsent: text, ...files } : { unsent: undefined }
            if (returnsQueuedTextOnInterrupt) queues.clear(agent.id)
            try {
              await stopLog?.record(dir, threadPrefix, time)
            } catch (error) {
              console.error(c.req.path, error)
              return c.json(
                { error: '応答を停止しましたが、中断履歴を保存できませんでした', ...unsent },
                503,
              )
            }
            return c.json({ ok: true, ...unsent }, 200)
          }
        } catch (error) {
          console.error(c.req.path, error)
        } finally {
          events.changed()
        }
        return c.json({ error: '停止を確認できません。TUIで状態を確認してください' }, 503)
      },
    )
    .post(
      '/conversation/scheduled',
      selectAgent,
      validator('json', (body: { text: string; threadPrefix: string; dueAtMs: number }, c) => {
        const now = Date.now()
        if (
          typeof body?.text !== 'string' ||
          !body.text.trim() ||
          /[^\P{Cc}\t\n\r]/u.test(body.text) ||
          typeof body.threadPrefix !== 'string' ||
          !body.threadPrefix ||
          !Number.isInteger(body.dueAtMs) ||
          body.dueAtMs <= now ||
          body.dueAtMs > now + maxScheduleAheadMs
        )
          return c.json({ error: '予約の内容を確認してください' }, 400)
        return { ...body, text: body.text.replaceAll('\r\n', '\n') }
      }),
      (c) => {
        const agent = c.env.target!
        const { text, threadPrefix, dueAtMs } = c.req.valid('json')
        if (isShellCommand(agent.cli, text) || isSlashCommand(text))
          return c.json({ error: 'コマンドは予約できません' }, 400)
        if (!scheduled.add(agent.id, text, threadPrefix, dueAtMs))
          return c.json({ error: 'このエージェントにはすでに予約があります' }, 409)
        events.changed()
        return c.json({ ok: true }, 200)
      },
    )
    .delete('/conversation/scheduled', selectAgent, (c) => {
      const result = scheduled.cancel(c.env.target!.id)
      if (result === 'missing') return c.json({ error: '予約が見つかりません' }, 404)
      if (result === 'firing') return c.json({ error: '送信中のため取り消せません' }, 409)
      events.changed()
      return c.json({ text: result }, 200)
    })
    .delete('/conversation/delegation-reservation', selectAgent, (c) => {
      const result = reservations.cancel(c.env.target!.id)
      if (result === 'missing') return c.json({ error: '依頼の予約が見つかりません' }, 404)
      if (result === 'sending') return c.json({ error: '送信中のため取り消せません' }, 409)
      return c.json({ ok: true as const }, 200)
    })
    .post(
      '/conversation/send',
      selectAgent,
      validator('form', ({ text, threadPrefix, files, references, autoInterrupt }, c) => {
        const attachments = attachmentFiles(files)
        const paths = referencedPaths(references)
        if (
          typeof text !== 'string' ||
          (threadPrefix !== undefined && typeof threadPrefix !== 'string') ||
          (!text.trim() && !attachments?.length && !paths?.length) ||
          /[^\P{Cc}\t\n\r]/u.test(text)
        )
          return c.json({ error: 'メッセージを確認してください' }, 400)
        if (!attachments || !paths)
          return c.json({ error: 'ファイルのサイズ・個数を確認してください' }, 400)
        return {
          text: text.replaceAll('\r\n', '\n'),
          threadPrefix: threadPrefix || undefined,
          files: attachments,
          references: paths,
          autoInterrupt: autoInterrupt === 'on',
        }
      }),
      async (c) => {
        try {
          const input = c.req.valid('form')
          const agent = c.env.target!
          const { cli } = agent
          if (interrupting.has(agent.id)) return c.json({ error: '割り込み中です' }, 409)
          let text = input.text
          const hasFiles = input.files.length > 0 || input.references.length > 0
          if (hasFiles && isShellCommand(cli, text))
            return c.json({ error: 'シェルコマンドにはファイルを添付できません' }, 400)
          if (hasFiles && isSlashCommand(text))
            return c.json({ error: 'コマンドにはファイルを添付できません。' + plainTextHint }, 400)
          if (/^\/resume(?:\s|$)/.test(text.trim())) {
            const id = text.trim().slice('/resume'.length).trim()
            if (!uuidPattern.test(id)) return c.json({ error: '会話を選択してください' }, 400)
            if (!(await getThreads(agent)).some((thread) => thread.id === id))
              return c.json({ error: '選択した会話が見つかりません' }, 404)
            text = '/resume ' + id
          } else if (text.trim() === '/new') {
            text = providers[cli].newConversationCommand
          } else if (isSlashCommand(text)) {
            if (!providers[cli].allowsSlashCommandsFromGui && text.trim() !== '/compact')
              return c.json({ error: 'このコマンドはTUIで実行してください。' + plainTextHint }, 400)
          } else if (text.startsWith('/')) {
            text = ' ' + text
          }
          const compact = text.trim() === '/compact'
          const snapshot = compact ? await getHistory(agent, dir) : null
          const before = typeof snapshot === 'object' ? snapshot : null
          if (compact && (!before || before.threadPrefix !== input.threadPrefix))
            return c.json({ error: '送信前に状態が変わりました。もう一度送信してください' }, 409)
          let sentAtMs = 0
          const result = await withAttachments(
            dir,
            text,
            input.files,
            input.references,
            async (message) => {
              sentAtMs = Date.now()
              const result = await send(message, events, input.threadPrefix, agent)
              if (result === 'sent' && before) compactions.accept(agent.id, before, sentAtMs)
              if (result === 'queued') queues.add(agent.id, message, sentAtMs)
              return result
            },
          )
          const interrupts = input.autoInterrupt && !!providers[cli].sendQueuedNowKey
          if (result === 'queued' && interrupts && input.threadPrefix) {
            try {
              const interrupted = await interruptQueue(agent, input.threadPrefix, sentAtMs)
              return c.json({ ok: true, retryAtMs: interrupted ? null : sentAtMs }, 200)
            } catch (error) {
              console.error(c.req.path, error)
              return c.json(
                {
                  ok: true,
                  retryAtMs: sentAtMs,
                  warning: '割り込みを確認できません。再送前にTUIを確認してください',
                },
                200,
              )
            }
          }
          if (result === 'sent' || result === 'queued') {
            events.changed()
            if (result === 'queued') return c.json({ ok: true, queuedAtMs: sentAtMs }, 200)
            if (before) return c.json({ ok: true, compactingSinceMs: sentAtMs }, 200)
            return c.json({ ok: true }, 200)
          }
          const errors = {
            working: '処理中です。完了後にもう一度送信してください',
            blocked: '入力待ちです。TUIで内容を確認してください',
            unavailable: 'CLIが送信を受け付けられません。TUIで状態を確認してください',
            changed: '送信前に状態が変わりました。もう一度送信してください',
            unknownCommand: 'CLIにないコマンドです。' + plainTextHint,
          }
          return c.json({ error: errors[result] }, 409)
        } catch (error) {
          console.error(c.req.path, error)
          return c.json({ error: '送信結果を確認できません。TUIを確認してください' }, 503)
        }
      },
    )
    .get('/conversation/attachments/:batch/:name', async (c) => {
      const { batch, name } = c.req.param()
      const file = storedFile(dir, batch, name)
      if (!file || !(await file.exists())) return c.notFound()
      return new Response(file, {
        headers: {
          'Content-Disposition': 'attachment',
          'Cache-Control': 'private, no-store',
          'X-Content-Type-Options': 'nosniff',
        },
      })
    })
    .get('/conversation/images/:batch/:name', async (c) => {
      const { batch, name } = c.req.param()
      return (await imageResponse(imageFile(dir, batch, name))) ?? c.notFound()
    })
    .get('/conversation/generated-images/:cli/:threadId/:name', async (c) => {
      const { cli, threadId, name } = c.req.param()
      return (await imageResponse(generatedImageFile(cli, threadId, name))) ?? c.notFound()
    })
    .get('/conversation/workspace-images', selectWorkspace, async (c) => {
      const path = c.req.query('path') ?? ''
      const image = await workspaceFile(
        c.env.workspace!.cwd,
        path,
        imageExtensionPattern,
        temporaryFiles.get(c.env.workspace!.agentId ?? ''),
      )
      return (await imageResponse(image && Bun.file(image.file))) ?? c.notFound()
    })
    .get('/conversation/workspace-tree', selectWorkspace, async (c) => {
      try {
        return c.json({ files: await workspaceFiles(c.env.workspace!.cwd) }, 200)
      } catch (error) {
        console.error(c.req.path, error)
        return c.json({ error: 'ファイルの一覧を取得できません' }, 503)
      }
    })
    .get(
      '/conversation/workspace-diff',
      selectWorkspace,
      validator('query', ({ path }, c) =>
        typeof path === 'string' && path
          ? { path }
          : c.json({ error: 'ファイルを指定してください' }, 400),
      ),
      async (c) => {
        try {
          const diff = await workspaceDiff(c.env.workspace!.cwd, c.req.valid('query').path)
          if (diff === 'tooLarge')
            return c.json({ error: '差分が1MBを超えるため表示できません' }, 413)
          return c.body(diff, 200, {
            'Content-Type': 'text/plain',
            'Cache-Control': 'private, no-store',
            'X-Content-Type-Options': 'nosniff',
          })
        } catch (error) {
          console.error(c.req.path, error)
          return c.json({ error: '差分を取得できません' }, 503)
        }
      },
    )
    .get(
      '/conversation/commits',
      selectWorkspace,
      validator('query', ({ hash }, c) =>
        typeof hash === 'string' && commitHashPattern.test(hash)
          ? { hash }
          : c.json({ error: 'コミットを指定してください' }, 400),
      ),
      async (c) => {
        try {
          const summary = await commitSummary(c.env.workspace!.cwd, c.req.valid('query').hash)
          if (!summary) return c.json({ error: 'コミットが見つかりません' }, 404)
          return c.json(summary, 200)
        } catch (error) {
          console.error(c.req.path, error)
          return c.json({ error: 'コミットを読み込めません' }, 503)
        }
      },
    )
    .get(
      '/conversation/commit-diff',
      selectWorkspace,
      validator('query', ({ hash, path }, c) =>
        typeof hash === 'string' && commitHashPattern.test(hash) && typeof path === 'string' && path
          ? { hash, path }
          : c.json({ error: 'コミットとファイルを指定してください' }, 400),
      ),
      async (c) => {
        try {
          const { hash, path } = c.req.valid('query')
          const diff = await commitDiff(c.env.workspace!.cwd, hash, path)
          if (!diff) return c.json({ error: '差分が見つかりません' }, 404)
          if (diff === 'tooLarge')
            return c.json({ error: '差分が1MBを超えるため表示できません' }, 413)
          return c.body(diff, 200, {
            'Content-Type': 'text/plain',
            'Cache-Control': 'private, no-store',
            'X-Content-Type-Options': 'nosniff',
          })
        } catch (error) {
          console.error(c.req.path, error)
          return c.json({ error: '差分を取得できません' }, 503)
        }
      },
    )
    .get(
      '/conversation/workspace-files',
      selectWorkspace,
      validator('query', ({ path }: { path?: string }) => ({ path: path ?? '' })),
      async (c) =>
        (await linkedFileResponse(
          c.env.workspace!.cwd,
          c.req.valid('query').path,
          temporaryFiles.get(c.env.workspace!.agentId ?? ''),
        )) ?? c.notFound(),
    )
    .get('/conversation/env-file', selectWorkspace, envPathValidator, async (c) => {
      try {
        return c.json(await readEnvFile(c.env.workspace!.cwd, c.req.valid('query').path), 200)
      } catch (error) {
        return envFailure(c, error)
      }
    })
    .post(
      '/conversation/env-file/value',
      selectWorkspace,
      envPathValidator,
      validator('json', (body: { key: string }, c) =>
        typeof body?.key === 'string'
          ? { key: body.key }
          : c.json({ error: 'キーを指定してください' }, 400),
      ),
      async (c) => {
        try {
          const { path } = c.req.valid('query')
          const value = await readEnvValue(c.env.workspace!.cwd, path, c.req.valid('json').key)
          return c.json({ value }, 200)
        } catch (error) {
          return envFailure(c, error)
        }
      },
    )
    .put(
      '/conversation/env-file',
      selectWorkspace,
      envPathValidator,
      validator('json', (body: { version: string | null; values: EnvEntry[] }, c) => {
        const { version, values } = body ?? {}
        if (
          (version !== null && typeof version !== 'string') ||
          !Array.isArray(values) ||
          !values.every(isEnvChange)
        )
          return c.json({ error: 'キーと値を確認してください' }, 400)
        return { version, values }
      }),
      async (c) => {
        try {
          const { path } = c.req.valid('query')
          return c.json(await writeEnvFile(c.env.workspace!.cwd, path, c.req.valid('json')), 200)
        } catch (error) {
          return envFailure(c, error)
        }
      },
    )
    .delete('/conversation/env-file', selectWorkspace, envPathValidator, async (c) => {
      try {
        await deleteEnvFile(c.env.workspace!.cwd, c.req.valid('query').path)
        return c.json({ ok: true }, 200)
      } catch (error) {
        return envFailure(c, error)
      }
    })
    .get(
      '/conversation/workspace-folders',
      selectWorkspace,
      validator('query', ({ path }, c) =>
        typeof path === 'string' && /[^/]\/$/.test(path)
          ? { path }
          : c.json({ error: 'フォルダーを指定してください' }, 400),
      ),
      async (c) => {
        try {
          const zip = await zippedFolder(c.env.workspace!.cwd, c.req.valid('query').path)
          if (zip === 'tooLarge')
            return c.json({ error: 'フォルダーが1GBを超えるためダウンロードできません' }, 413)
          return zip ?? c.notFound()
        } catch (error) {
          console.error(c.req.path, error)
          return c.json({ error: 'フォルダーを取得できません' }, 503)
        }
      },
    )
    .post(
      '/conversation/previews',
      selectWorkspace,
      validator('json', (body: { path: string }, c) =>
        typeof body?.path === 'string'
          ? { path: body.path }
          : c.json({ error: 'ファイルを指定してください' }, 400),
      ),
      async (c) => {
        const { session, workspace } = c.env
        const page = await workspacePage(
          workspace!.cwd,
          c.req.valid('json').path,
          temporaryFiles.get(workspace!.agentId ?? ''),
        )
        if (!page) return c.json({ error: 'ファイルが見つかりません' }, 404)
        return c.json({ url: previews.open(session!, workspace!, page.path) }, 200)
      },
    )
    .get('/conversation/history', selectAgent, async (c) => {
      try {
        const agent = c.env.target!
        return c.json(await read(agent), 200)
      } catch (error) {
        console.error(c.req.path, error)
        return c.json({ error: '会話履歴を取得できません' }, 503)
      }
    })
}
