import { decodeImages, imageFile, messageImages, withImages } from './images'
import { readModelInfo } from './model-info'
import { applyAgyStops, listAgyThreads, readAgyHistory, recordAgyStop } from './agy'
import { listClaudeThreads, readClaudeHistory } from './claude'
import type { Cli } from './terminal'
import { HistoryEvents } from './events'
import { validator } from 'hono/validator'
import { agentStatuses, findTerminal, sendMessage, stopMessage, terminalCli } from './terminal'
import { createAuth } from './auth'
import { readHistory, listThreads } from './history'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { projects } from './sample-projects'

function readCoreStatus(): Promise<{ core: { name: string }; version: string }> {
  return Bun.$`hc server status --json`.quiet().json()
}

const selectCli = validator('query', (query: { cli?: Cli }, c) => {
  if (
    query.cli !== undefined &&
    query.cli !== 'agy' &&
    query.cli !== 'claude' &&
    query.cli !== 'codex'
  )
    return c.json({ error: '不明なCLIです' }, 400)
  return query.cli ?? 'codex'
})

async function readConversation(cli: Cli) {
  const terminal = await findTerminal(cli)
  if (!terminal?.threadPrefix) return null
  const { threadPrefix } = terminal
  const [history, modelInfo] = await Promise.all([
    cli === 'agy'
      ? readAgyHistory(threadPrefix)
      : cli === 'claude'
        ? readClaudeHistory(threadPrefix)
        : readHistory(threadPrefix),
    readModelInfo(cli, terminal.address),
  ])
  if (!history) return null
  const context = Array.isArray(history) ? terminal.context : history.context
  if (!Array.isArray(history) && modelInfo && history.modelId?.startsWith(modelInfo.id)) {
    modelInfo.id = history.modelId
  }
  return {
    messages: Array.isArray(history) ? history : history.messages,
    ...(context ? { context } : {}),
    modelInfo,
    threadPrefix,
    working: terminal.status === 'working',
  }
}

export function createApi(
  dir: string,
  getStatus = readCoreStatus,
  getHistory = readConversation,
  send = sendMessage,
  events = new HistoryEvents(),
  getThreads = (cli: Cli) =>
    cli === 'agy' ? listAgyThreads() : cli === 'claude' ? listClaudeThreads() : listThreads(),
  stop = stopMessage,
) {
  const namesPath = dir + '/agent-names.json'
  function readNames(): Record<string, string> {
    return existsSync(namesPath) ? JSON.parse(readFileSync(namesPath, 'utf8')) : {}
  }

  return createAuth(dir, (id) => events.disconnect(id))
    .get('/terminal', (c) => {
      if (!terminalCli(c.req.url)) return c.json({ error: '不明なCLIです' }, 400)
      if (c.req.header('Origin') !== new URL(c.req.url).origin)
        return c.json({ error: 'forbidden' }, 403)
      return c.body(null, 204)
    })
    .get('/projects', (c) => {
      const names = readNames()
      return c.json(
        projects.map((project) => ({
          ...project,
          agents: project.agents.map((agent) => ({
            ...agent,
            name: names[project.id + '/' + agent.id] ?? agent.name,
          })),
        })),
      )
    })
    .patch(
      '/projects/:projectId/agents/:agentId',
      validator('json', (body: { name: string }, c) => {
        const name = typeof body?.name === 'string' ? body.name.trim() : ''
        if (!name || name.length > 64 || /[\r\n]/.test(name))
          return c.json({ error: '名前は1〜64文字で入力してください' }, 400)
        return { name }
      }),
      (c) => {
        const { projectId, agentId } = c.req.param()
        const project = projects.find((item) => item.id === projectId)
        if (!project?.agents.some((agent) => agent.id === agentId))
          return c.json({ error: 'エージェントが見つかりません' }, 404)
        const { name } = c.req.valid('json')
        const names = readNames()
        names[projectId + '/' + agentId] = name
        writeFileSync(namesPath + '.tmp', JSON.stringify(names), { mode: 0o600 })
        renameSync(namesPath + '.tmp', namesPath)
        return c.json({ name }, 200)
      },
    )
    .get('/sandbox/statuses', async (c) => {
      try {
        return c.json(await agentStatuses(), 200)
      } catch {
        return c.json({ error: 'エージェントの状態を取得できません' }, 503)
      }
    })
    .get('/sandbox/threads', selectCli, async (c) => {
      try {
        return c.json({ threads: await getThreads(c.req.valid('query')) }, 200)
      } catch {
        return c.json({ error: '履歴一覧を取得できません' }, 503)
      }
    })
    .get('/sandbox/events', (c) => events.subscribe(c.env.session!, c.req.raw.signal))
    .post(
      '/sandbox/stop',
      selectCli,
      validator('json', (body: { threadPrefix: string }, c) => {
        if (typeof body?.threadPrefix !== 'string' || !body.threadPrefix.trim())
          return c.json({ error: '会話を確認してください' }, 400)
        return body
      }),
      async (c) => {
        try {
          const cli = c.req.valid('query')
          const { threadPrefix } = c.req.valid('json')
          const time = Date.now()
          const result = await stop(cli, threadPrefix)
          if (result === 'changed')
            return c.json({ error: 'この会話はすでに処理中ではありません' }, 409)
          if (result === 'stopped') {
            if (cli === 'agy') {
              try {
                await recordAgyStop(dir, threadPrefix, time)
              } catch {
                return c.json(
                  { error: '応答を停止しましたが、中断履歴を保存できませんでした' },
                  503,
                )
              }
            }
            return c.json({ ok: true }, 200)
          }
        } catch {
          // The CLI may have stopped even if its response was lost.
        } finally {
          events.changed()
        }
        return c.json({ error: '停止を確認できません。TUIで状態を確認してください' }, 503)
      },
    )
    .post(
      '/sandbox/send',
      selectCli,
      validator('json', (body: { text: string; images?: string[]; threadPrefix?: string }, c) => {
        if (
          typeof body?.text !== 'string' ||
          (!body.text.trim() && !body.images?.length) ||
          /[^\P{Cc}\t\n\r]/u.test(body.text)
        )
          return c.json({ error: 'メッセージを確認してください' }, 400)
        return body
      }),
      async (c) => {
        try {
          const input = c.req.valid('json')
          const cli = c.req.valid('query')
          const images = decodeImages(input.images === undefined ? [] : input.images)
          if (!images) return c.json({ error: '画像の形式・サイズ・枚数を確認してください' }, 400)
          let text = input.text
          if (images.length && text.trimStart().startsWith('/'))
            return c.json({ error: 'コマンドには画像を添付できません' }, 400)
          if (/^\/resume(?:\s|$)/.test(text.trim())) {
            const id = text.trim().slice('/resume'.length).trim()
            if (!/^[0-9a-f-]{36}$/.test(id)) return c.json({ error: '会話を選択してください' }, 400)
            if (!(await getThreads(cli)).some((thread) => thread.id === id))
              return c.json({ error: '選択した会話が見つかりません' }, 404)
            text = '/resume ' + id
          } else if (text.trim() === '/new') {
            text = cli === 'agy' ? '/new' : '/clear'
          } else if (cli === 'agy' && text.trimStart().startsWith('/')) {
            return c.json({ error: 'このコマンドはTUIで実行してください' }, 400)
          }
          const result = await withImages(dir, text, images, (message) =>
            send(message, events, input.threadPrefix, cli),
          )
          if (result === 'sent') {
            events.changed()
            return c.json({ ok: true }, 200)
          }
          const errors = {
            working: '処理中です。完了後にもう一度送信してください',
            blocked: '確認待ちです。TUIで内容を確認してください',
            unavailable: 'CLIが送信を受け付けられません。TUIで状態を確認してください',
            changed: '送信前に状態が変わりました。もう一度送信してください',
          }
          return c.json({ error: errors[result] }, 409)
        } catch {
          return c.json({ error: '送信結果を確認できません。TUIを確認してください' }, 503)
        }
      },
    )
    .get('/sandbox/images/:batch/:name', async (c) => {
      const { batch, name } = c.req.param()
      const file = imageFile(dir, batch, name)
      if (!file || !(await file.exists())) return c.notFound()
      return new Response(file, {
        headers: { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' },
      })
    })
    .get('/sandbox/history', selectCli, async (c) => {
      try {
        const history = await getHistory(c.req.valid('query'))
        if (!history) {
          if (c.req.valid('query') === 'agy')
            return c.json({ tuiNotice: 'TUIでAntigravityの会話を開始してください。' }, 200)
          const name = c.req.valid('query') === 'claude' ? 'Claude Code' : 'Codex'
          return c.json({ tuiNotice: `TUIで${name}を開き、確認を済ませてください。` }, 200)
        }
        if (c.req.valid('query') === 'agy')
          await applyAgyStops(dir, history.threadPrefix, history.messages)
        return c.json(
          { ...history, messages: history.messages.map((message) => messageImages(dir, message)) },
          200,
        )
      } catch {
        return c.json({ error: '会話履歴を取得できません' }, 503)
      }
    })
    .get('/core', async (c) => {
      try {
        const status = await getStatus()
        return c.json({ name: status.core.name, version: status.version }, 200)
      } catch {
        return c.json({ error: 'herdr-core の状態を取得できません' }, 503)
      }
    })
}

export type Api = ReturnType<typeof createApi>
