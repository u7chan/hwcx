import { randomBytes } from 'node:crypto'
import { decodeImages, imageFile, messageImages, withImages } from './images'
import { readModelInfo } from './model-info'
import { applyAgyStops, listAgyThreads, readAgyHistory, recordAgyStop } from './agy'
import { listClaudeThreads, readClaudeHistory } from './claude'
import type { Provider } from '../shared/project'
import { HistoryEvents } from './events'
import { validator } from 'hono/validator'
import { closeTerminal, agentStatuses, findTerminal, sendMessage, stopMessage } from './terminal'
import { createAuth } from './auth'
import { codexResumeId, readHistory, listThreads } from './history'
import {
  agentStates,
  setAgentState,
  readNames,
  projectList,
  savedAgents,
  targets,
  writeSettings,
  type Target,
} from './agents'

function readCoreStatus(): Promise<{ core: { name: string }; version: string }> {
  return Bun.$`hc server status --json`.quiet().json()
}

async function readConversation(agent: Target) {
  const { cli, cwd } = agent
  const terminal = await findTerminal(agent)
  if (!terminal?.threadPrefix) return null
  const { threadPrefix } = terminal
  const [history, modelInfo] = await Promise.all([
    cli === 'agy'
      ? readAgyHistory(threadPrefix)
      : cli === 'claude'
        ? readClaudeHistory(threadPrefix, cwd)
        : readHistory(threadPrefix, cwd),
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
  getThreads = ({ cli, cwd }: Target) =>
    cli === 'agy'
      ? listAgyThreads(cwd)
      : cli === 'claude'
        ? listClaudeThreads(cwd)
        : listThreads(cwd),
  stop = stopMessage,
  close = closeTerminal,
) {
  const changing = new Set<string>()
  const selectAgent = validator('query', (query: { agentId?: string; cli?: Provider }, c) => {
    const id = query.agentId ?? query.cli ?? 'codex'
    const agent = targets(dir).find((item) => item.id === id)
    if (!agent || agent.closedAt || changing.has(id) || (query.cli && query.cli !== agent.cli))
      return c.json({ error: '不明なエージェントです' }, 400)
    c.env.target = agent
    return { agentId: id }
  })
  return createAuth(dir, (id) => events.disconnect(id))
    .get('/terminal', selectAgent, (c) => {
      if (c.req.header('Origin') !== new URL(c.req.url).origin)
        return c.json({ error: 'forbidden' }, 403)
      return c.body(null, 204)
    })
    .get('/projects', (c) => c.json(projectList(dir)))
    .post(
      '/projects/:projectId/agents',
      validator('json', (body: { provider: Provider; name: string; worktreeId: string }, c) => {
        const name = typeof body?.name === 'string' ? body.name.trim() : ''
        if (!name || name.length > 64 || /[\r\n]/.test(name))
          return c.json({ error: '名前は1〜64文字で入力してください' }, 400)
        if (!['codex', 'claude', 'agy'].includes(body.provider))
          return c.json({ error: 'プロバイダーを選択してください' }, 400)
        return { name, provider: body.provider, worktreeId: body.worktreeId }
      }),
      (c) => {
        const projectId = c.req.param('projectId')
        const project = projectList(dir).find((item) => item.id === projectId)
        if (!project) return c.json({ error: 'プロジェクトが見つかりません' }, 404)
        const input = c.req.valid('json')
        if (!project.worktrees.some((tree) => tree.id === input.worktreeId && tree.available))
          return c.json({ error: '作業先が見つかりません' }, 400)
        const agent = { ...input, id: randomBytes(12).toString('hex'), terminal: true }
        writeSettings(dir + '/agents.json', [...savedAgents(dir), { ...agent, projectId }])
        return c.json(agent, 201)
      },
    )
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
        const project = projectList(dir).find((item) => item.id === projectId)
        if (!project?.agents.some((agent) => agent.id === agentId))
          return c.json({ error: 'エージェントが見つかりません' }, 404)
        const { name } = c.req.valid('json')
        const names = readNames(dir)
        names[projectId + '/' + agentId] = name
        writeSettings(dir + '/agent-names.json', names)
        return c.json({ name }, 200)
      },
    )
    .post(
      '/agents/:id/state',
      validator('json', (body: { action: 'close' | 'reopen'; confirmed?: string }, c) => {
        if (body?.action !== 'close' && body?.action !== 'reopen')
          return c.json({ error: '操作を確認してください' }, 400)
        return body
      }),
      async (c) => {
        const id = c.req.param('id')
        const agent = targets(dir).find((item) => item.id === id)
        if (!agent) return c.json({ error: 'エージェントが見つかりません' }, 404)
        const { action, confirmed } = c.req.valid('json')
        if (changing.has(id)) return c.json({ error: '処理中です' }, 409)
        changing.add(id)
        try {
          if (action === 'close' && !agent.closedAt) {
            const result = await close(agent, confirmed ?? '')
            if (result.warning) return c.json({ warning: result.warning }, 409)
            setAgentState(dir, id, { closedAt: Date.now(), threadPrefix: result.threadPrefix })
          } else if (action === 'reopen' && agent.closedAt) {
            const prefix = agentStates(dir)[id]?.threadPrefix
            let resumeId: string | undefined
            if (prefix) {
              if (agent.cli === 'codex') resumeId = await codexResumeId(prefix, agent.cwd)
              else if (agent.cli === 'claude') {
                const history = await readClaudeHistory(prefix, agent.cwd)
                if (history.messages.length) resumeId = prefix
              } else if ((await readAgyHistory(prefix)).length) resumeId = prefix
            }
            setAgentState(dir, id, { resumeId })
          }
          return c.json({ projects: projectList(dir) }, 200)
        } catch {
          return c.json(
            {
              error:
                action === 'close'
                  ? 'エージェントを閉じられませんでした'
                  : 'エージェントを再開できませんでした',
            },
            503,
          )
        } finally {
          changing.delete(id)
        }
      },
    )
    .get('/sandbox/statuses', async (c) => {
      try {
        return c.json(await agentStatuses(targets(dir)), 200)
      } catch {
        return c.json({ error: 'エージェントの状態を取得できません' }, 503)
      }
    })
    .get('/sandbox/threads', selectAgent, async (c) => {
      try {
        return c.json({ threads: await getThreads(c.env.target!) }, 200)
      } catch {
        return c.json({ error: '履歴一覧を取得できません' }, 503)
      }
    })
    .get('/sandbox/events', (c) => events.subscribe(c.env.session!, c.req.raw.signal))
    .post(
      '/sandbox/stop',
      selectAgent,
      validator('json', (body: { threadPrefix: string }, c) => {
        if (typeof body?.threadPrefix !== 'string' || !body.threadPrefix.trim())
          return c.json({ error: '会話を確認してください' }, 400)
        return body
      }),
      async (c) => {
        try {
          const agent = c.env.target!
          const { cli } = agent
          const { threadPrefix } = c.req.valid('json')
          const time = Date.now()
          const result = await stop(agent, threadPrefix)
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
      selectAgent,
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
          const agent = c.env.target!
          const { cli } = agent
          const images = decodeImages(input.images === undefined ? [] : input.images)
          if (!images) return c.json({ error: '画像の形式・サイズ・枚数を確認してください' }, 400)
          let text = input.text
          if (images.length && text.trimStart().startsWith('/'))
            return c.json({ error: 'コマンドには画像を添付できません' }, 400)
          if (/^\/resume(?:\s|$)/.test(text.trim())) {
            const id = text.trim().slice('/resume'.length).trim()
            if (!/^[0-9a-f-]{36}$/.test(id)) return c.json({ error: '会話を選択してください' }, 400)
            if (!(await getThreads(agent)).some((thread) => thread.id === id))
              return c.json({ error: '選択した会話が見つかりません' }, 404)
            text = '/resume ' + id
          } else if (text.trim() === '/new') {
            text = cli === 'agy' ? '/new' : '/clear'
          } else if (cli === 'agy' && text.trimStart().startsWith('/')) {
            return c.json({ error: 'このコマンドはTUIで実行してください' }, 400)
          }
          const result = await withImages(dir, text, images, (message) =>
            send(message, events, input.threadPrefix, agent),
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
    .get('/sandbox/history', selectAgent, async (c) => {
      try {
        const agent = c.env.target!
        const history = await getHistory(agent)
        if (!history) {
          if (agent.cli === 'agy')
            return c.json({ tuiNotice: 'TUIでAntigravityの会話を開始してください。' }, 200)
          const name = agent.cli === 'claude' ? 'Claude Code' : 'Codex'
          return c.json({ tuiNotice: `TUIで${name}を開き、確認を済ませてください。` }, 200)
        }
        if (agent.cli === 'agy') await applyAgyStops(dir, history.threadPrefix, history.messages)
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
