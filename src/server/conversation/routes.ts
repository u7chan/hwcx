import type { Exchanges } from '../messaging/exchanges'
import { historyDelta, type History } from './delta'
import { Hono } from 'hono'
import type { AuthBindings } from '../auth/auth'
import { validator } from 'hono/validator'
import {
  attachmentFiles,
  storedFile,
  splitAttachments,
  imageFile,
  messageAttachments,
  referencedPaths,
  withAttachments,
} from './attachments'
import { readGeneratedImage } from './generated-images'
import { mentionedCommits } from './commits'
import { withMentionedFiles } from './mentioned-files'
import { imageResponse, privateHeaders } from './private-response'
import type { TemporaryFiles } from './temporary-files'
import type { PullRequests } from './pull-request'
import type { agentSelector } from '../projects/routes'
import { findTarget } from '../projects/agents'
import type { HistoryEvents } from './events'
import { Compactions } from './compaction'
import type { MessageQueues } from './queue'
import type { ScheduledMessages } from './scheduled'
import type { DelegationReservations } from '../messaging/delegation-reservations'
import type { AgentMessages } from '../messaging/messages'
import { maxScheduleAheadMs } from '../../shared/scheduled'
import { isShellCommand } from '../../shared/shell-command'
import { isSlashCommand, plainTextHint } from '../../shared/slash-command'
import { outputVersion, withoutOutputs, type DisplayedMessage } from './command-output'
import type { SlashItems } from './slash-items'
import { olderItemsOf, pageStart } from './pages'
import { conversationId, messagesIn, type listThreads, type readConversation } from './history'
import type { sendQueuedNow, sendMessage, stopMessage, trustFolder } from '../terminal/messages'
import { NotInstalledError } from '../terminal/installation'
import { repositoryRoot } from '../projects/repositories'
import { uuidPattern } from '../uuid'
import { providerOf, providers } from '../providers/providers'
import { providerLabels } from '../../shared/project'

type OlderPageRequest = { conversation: string; head: string; version: string; before: string }

const projectThreadsUnsupported = 'このCLIでは別の作業先の会話を選べません'

export function conversationRoutes(
  dir: string,
  selectAgent: ReturnType<typeof agentSelector>,
  {
    events,
    exchanges,
    queues,
    scheduled,
    reservations,
    messages,
    getHistory,
    send,
    getThreads,
    sendNow,
    stop,
    trust,
    pullRequests,
    temporaryFiles,
    slashItems,
  }: {
    exchanges: Exchanges
    queues: MessageQueues
    scheduled: ScheduledMessages
    reservations: DelegationReservations
    messages: Pick<AgentMessages, 'currentSession' | 'recordedSession'>
    events: HistoryEvents
    getHistory: typeof readConversation
    send: typeof sendMessage
    getThreads: typeof listThreads
    sendNow: typeof sendQueuedNow
    stop: typeof stopMessage
    trust: typeof trustFolder
    pullRequests: PullRequests
    temporaryFiles: TemporaryFiles
    slashItems: SlashItems
  },
) {
  const compactions = new Compactions(() => events.changed())

  const interrupting = new Set<string>()

  async function slashCommandRefusal(agent: Agent, text: string) {
    if (providers[agent.cli].allowsSlashCommandsFromGui || text.trim() === '/compact') return
    const name = text.trim().split(/\s/)[0]!.slice(1)
    try {
      if (await slashItems.offers(agent, name)) return
    } catch (error) {
      console.error('slash items', agent.cli, error)
      return {
        error: 'コマンドの一覧を確認できないため、送信しませんでした。もう一度お試しください',
        status: 503,
      } as const
    }
    return { error: 'このコマンドはTUIで実行してください。' + plainTextHint, status: 400 } as const
  }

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

  type Agent = Parameters<typeof getHistory>[0]
  type Unreadable =
    NotInstalledError | Extract<Awaited<ReturnType<typeof getHistory>>, string | null>

  function noticeOf(agent: Agent, history: Unreadable) {
    if (history instanceof NotInstalledError)
      return {
        tuiNotice: history.message,
        stopped: true,
        switchable: false,
        notInstalled: true,
      }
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
    return {
      tuiNotice: providers[agent.cli].tuiNotice,
      stopped: false,
      switchable: providers[agent.cli].startsConversationFromGui,
    }
  }

  async function readItems(agent: Agent) {
    const readOrder = temporaryFiles.startReading()
    const history = await readHistory(agent)
    if (!history || typeof history !== 'object' || history instanceof NotInstalledError) {
      temporaryFiles.follow(agent.id, readOrder)
      return { notice: noticeOf(agent, history) }
    }
    await providers[agent.cli].stopLog?.apply(dir, history.threadPrefix, history.messages)
    const stopped = !!history.stopped
    const queued = stopped ? [] : queues.waiting(agent.id, history)
    const display = stopped
      ? { messages: history.messages, compactingSinceMs: undefined }
      : compactions.apply(agent.id, history)
    const conversation = conversationId(history)
    const exchanged = exchanges.history(
      agent.id,
      conversation,
      display.messages.map((message) => messageAttachments(dir, message)),
      queued.map((message) => messageAttachments(dir, message)),
    )
    const items = withoutOutputs(exchanged.messages, history)
    temporaryFiles.follow(agent.id, readOrder, conversation, items)
    return {
      conversation,
      items,
      state: {
        ...history,
        compactingSinceMs: display.compactingSinceMs,
        scheduled: scheduled.view(agent.id),
        delegationReservations: reservations.view(agent.id),
        ...(exchanged.queued ? { queued: withoutOutputs(exchanged.queued, history) } : {}),
      },
    }
  }

  async function withMentions(agent: Agent, conversation: string, items: DisplayedMessage[]) {
    const [messages, commits] = await Promise.all([
      Promise.all(
        items.map(async (item) => {
          const paths = new Set<string>()
          const message = await withMentionedFiles(agent, item, paths)
          temporaryFiles.allow(agent.id, conversation, item, paths)
          return message
        }),
      ),
      mentionedCommits(agent.cwd, items),
    ])
    return messages.map((message, index) =>
      commits[index]?.length ? { ...message, commits: commits[index] } : message,
    )
  }

  async function readFrom(agent: Agent, wanted?: { conversation: string; from: string }) {
    const current = await readItems(agent)
    if (current.notice) return current.notice
    const { conversation, items, state } = current
    const wantedStart =
      wanted?.conversation === conversation ? items.findIndex(({ id }) => id === wanted.from) : -1
    const start = wantedStart < 0 ? pageStart(items) : wantedStart
    return {
      ...state,
      messages: await withMentions(agent, conversation, items.slice(start)),
      ...olderItemsOf(items, start),
    }
  }

  async function readOlder(agent: Agent, requested: OlderPageRequest) {
    const current = await readItems(agent)
    if (current.notice || current.conversation !== requested.conversation) return
    const { conversation, items } = current
    const head = items.findIndex(({ id }) => id === requested.head)
    const end = items.findIndex(({ id }) => id === requested.before)
    if (end <= 0 || end > head || olderItemsOf(items, head).olderVersion !== requested.version)
      return
    const start = pageStart(items, end)
    return {
      messages: await withMentions(agent, conversation, items.slice(start, end)),
      before: olderItemsOf(items, start).before,
    }
  }

  return new Hono<{ Bindings: AuthBindings }>()
    .get(
      '/conversation/threads',
      selectAgent,
      validator('query', (query: { scope?: 'project' }) => query),
      async (c) => {
        const agent = c.env.target!
        const { projectThreads } = providerOf(agent)
        try {
          if (c.req.valid('query').scope !== 'project')
            return c.json({ threads: await getThreads(agent) }, 200)
          if (!projectThreads) return c.json({ error: projectThreadsUnsupported }, 400)
          return c.json({ threads: await projectThreads.list(agent.cwd) }, 200)
        } catch (error) {
          console.error(c.req.path, error)
          return c.json({ error: '履歴一覧を取得できません' }, 503)
        }
      },
    )
    .post('/conversation/threads/:threadId/copy', selectAgent, async (c) => {
      const agent = c.env.target!
      const { projectThreads } = providerOf(agent)
      if (!projectThreads) return c.json({ error: projectThreadsUnsupported }, 400)
      try {
        const threadId = await projectThreads.copy(c.req.param('threadId'), agent.cwd)
        if (!threadId) return c.json({ error: '選択した会話が見つかりません' }, 404)
        return c.json({ threadId }, 200)
      } catch (error) {
        console.error(c.req.path, error)
        return c.json({ error: '会話を引き継げませんでした。もう一度お試しください' }, 503)
      }
    })
    .get('/conversation/slash-items', selectAgent, async (c) => {
      try {
        return c.json(await slashItems.list(c.env.target!), 200)
      } catch (error) {
        console.error(c.req.path, error)
        return c.json({ error: 'スキルとコマンドの一覧を取得できません' }, 503)
      }
    })
    .get('/conversation/capabilities', selectAgent, async (c) => {
      const agent = c.env.target!
      try {
        const session = await messages.recordedSession(agent)
        const capabilities =
          session && (await providerOf(agent).recordedCapabilities(session, agent))
        return c.json({ capabilities: capabilities || null }, 200)
      } catch (error) {
        console.error(c.req.path, error)
        return c.json({ error: 'スキルと MCP を取得できません' }, 503)
      }
    })
    .get(
      '/conversation/pull-request',
      selectAgent,
      validator('query', ({ refresh }: { refresh?: string }) => ({ refresh })),
      async (c) => {
        const agent = c.env.target!
        let history: ReturnType<typeof messagesIn> | undefined
        const readMessages = async () => (history ??= messagesIn(await getHistory(agent, dir)))
        try {
          const refresh = c.req.valid('query').refresh === '1'
          const pullRequest = await pullRequests.find(agent.cwd, readMessages, refresh)
          const mergedAt = pullRequest?.mergedAtMs
          if (
            mergedAt != null &&
            (await readMessages()).some(
              ({ role, timestampMs }) =>
                role === 'user' && timestampMs !== null && timestampMs > mergedAt,
            )
          )
            return c.json({ pullRequest: null }, 200)
          return c.json({ pullRequest }, 200)
        } catch {
          return c.json({ error: 'プルリクエストを取得できません' }, 503)
        }
      },
    )
    .get(
      '/conversation/events',
      selectAgent,
      validator('query', (query: { conversation?: string; from?: string }) => query),
      (c) => {
        const { session, target } = c.env
        const { conversation, from } = c.req.valid('query')
        let wanted = conversation && from ? { conversation, from } : undefined
        let previous: History | null = null
        let working = false
        return events.subscribe(
          session!,
          c.req.raw.signal,
          async () => {
            try {
              const next = await readFrom(findTarget(dir, target!.id) ?? target!, wanted)
              working = 'working' in next && next.working
              if ('tuiNotice' in next || 'starting' in next) {
                previous = null
                return next
              }
              const [first] = next.messages
              wanted = first && { conversation: conversationId(next), from: first.id }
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
      },
    )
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
    .get(
      '/conversation/delegation-reservation',
      selectAgent,
      validator('query', ({ id }: { id?: string }) => ({ id })),
      (c) => {
        const request = reservations.request(c.env.target!.id, c.req.valid('query').id)
        if (!request) return c.json({ error: '依頼の予約が見つかりません' }, 404)
        return c.json(request, 200)
      },
    )
    .delete(
      '/conversation/delegation-reservation',
      selectAgent,
      validator('query', ({ id }: { id?: string }) => ({ id })),
      (c) => {
        try {
          const { id } = c.req.valid('query')
          const sourceMessage = reservations.unsentSourceMessage(c.env.target!.id, id)
          const result = reservations.cancel(c.env.target!.id, id)
          if (result === 'missing') return c.json({ error: '依頼の予約が見つかりません' }, 404)
          if (result === 'sending') return c.json({ error: '送信中のため取り消せません' }, 409)
          return c.json({ sourceMessage }, 200)
        } catch (error) {
          console.error(c.req.path, error)
          return c.json({ error: '依頼の予約を取り消せませんでした。もう一度お試しください' }, 503)
        }
      },
    )
    .post(
      '/conversation/delegation-reservation/retry',
      selectAgent,
      validator('query', ({ id }: { id?: string }) => ({ id })),
      async (c) => {
        const sourceAgentId = c.env.target!.id
        const sourceSession = await messages.currentSession(sourceAgentId).catch(() => undefined)
        if (!sourceSession)
          return c.json(
            { error: '依頼元の会話が始まっていません。メッセージを送ってからお試しください' },
            409,
          )
        try {
          const result = reservations.retry(sourceAgentId, c.req.valid('query').id, sourceSession)
          if (result === 'missing') return c.json({ error: '依頼が見つかりません' }, 404)
          if (result === 'sending') return c.json({ error: 'すでに送信中です' }, 409)
          if (result === 'sourceSwitched')
            return c.json({ error: '会話が切り替わったため、依頼を送りませんでした' }, 409)
          if (result === 'sourceClosed')
            return c.json(
              { error: '依頼元のエージェントが終了したか、処理中です。一覧を確認してください' },
              409,
            )
          if (result === 'notRetryable')
            return c.json({ error: 'この依頼は送り直せません。新しく依頼してください' }, 409)
          return c.json({ ok: true as const }, 200)
        } catch (error) {
          console.error(c.req.path, error)
          return c.json({ error: '依頼を受け付けられませんでした。もう一度お試しください' }, 503)
        }
      },
    )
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
            const refusal = await slashCommandRefusal(agent, text)
            if (refusal) return c.json({ error: refusal.error }, refusal.status)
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
            agent.isolation?.dir,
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
        headers: { ...privateHeaders, 'Content-Disposition': 'attachment' },
      })
    })
    .get('/conversation/images/:batch/:name', async (c) => {
      const { batch, name } = c.req.param()
      return (await imageResponse(imageFile(dir, batch, name))) ?? c.notFound()
    })
    .get('/conversation/generated-images/:source/:threadId/:name', async (c) => {
      const { source, threadId, name } = c.req.param()
      const image = await readGeneratedImage(source, threadId, name, dir)
      return image ? new Response(image, { headers: privateHeaders }) : c.notFound()
    })
    .get(
      '/conversation/output',
      selectAgent,
      validator('query', ({ conversation, id, version }: Record<string, unknown>, c) =>
        typeof conversation === 'string' && typeof id === 'string' && typeof version === 'string'
          ? { conversation, id, version }
          : c.json({ error: '出力を指定してください' }, 400),
      ),
      async (c) => {
        const requested = c.req.valid('query')
        try {
          const history = await getHistory(c.env.target!, dir)
          const isCurrent =
            history &&
            typeof history === 'object' &&
            conversationId(history) === requested.conversation
          const output = isCurrent
            ? history.messages.find(({ id }) => id === requested.id)?.output
            : undefined
          if (output === undefined || outputVersion(output) !== requested.version)
            return c.json({ error: '会話が更新されました' }, 409, privateHeaders)
          return c.json({ output }, 200, privateHeaders)
        } catch (error) {
          console.error(c.req.path, error)
          return c.json({ error: '出力を取得できません' }, 503, privateHeaders)
        }
      },
    )
    .get(
      '/conversation/history',
      selectAgent,
      validator('query', (query: Partial<OlderPageRequest>, c) => {
        const { before, conversation, head, version } = query
        return before === undefined || (conversation && head && version)
          ? query
          : c.json({ error: '過去の会話を指定してください' }, 400)
      }),
      async (c) => {
        const requested = c.req.valid('query')
        try {
          const agent = c.env.target!
          if (requested.before === undefined) return c.json(await readFrom(agent), 200)
          const page = await readOlder(agent, requested as OlderPageRequest)
          if (!page) return c.json({ error: '会話が更新されました' }, 409, privateHeaders)
          return c.json(page, 200, privateHeaders)
        } catch (error) {
          console.error(c.req.path, error)
          return c.json({ error: '会話履歴を取得できません' }, 503)
        }
      },
    )
}
