import { AgentMessages } from './messaging/messages'
import { validator } from 'hono/validator'
import { isProvider } from '../shared/project'
import { createAuth } from './auth/auth'
import { HistoryEvents } from './conversation/events'
import { listThreads, readConversation } from './conversation/history'
import { PagePreviews } from './conversation/page-previews'
import { conversationRoutes } from './conversation/routes'
import { createMcp } from './mcp/mcp'
import { agentSelector, projectRoutes } from './projects/routes'
import { readStartupSettings, writeStartupSettings, type StartupSettings } from './projects/startup'
import { sendQueuedNow, sendMessage, stopMessage } from './terminal/messages'
import { NotInstalledError, requireHc } from './terminal/installation'
import { agentStatuses, closeTerminal, openTerminal, restartTerminal } from './terminal/terminal'
import { createUsage } from './usage/usage'
import { selfRestartRoutes } from './self-restart/routes'
import { createSelfRestart } from './self-restart/self-restart'

async function readCoreStatus(): Promise<{ core: { name: string }; version: string }> {
  requireHc()
  return Bun.$`hc server status --json`.quiet().json()
}

type Dependencies = {
  messages: AgentMessages
  getStatus: typeof readCoreStatus
  getHistory: typeof readConversation
  send: typeof sendMessage
  events: HistoryEvents
  getThreads: typeof listThreads
  sendNow: typeof sendQueuedNow
  stop: typeof stopMessage
  open: typeof openTerminal
  close: typeof closeTerminal
  restart: typeof restartTerminal
  getAgentStatuses: typeof agentStatuses
  usage: ReturnType<typeof createUsage>
  mcp: ReturnType<typeof createMcp>
  previews: PagePreviews
}

export function createApi(dir: string, overrides: Partial<Dependencies> = {}) {
  const {
    getStatus = readCoreStatus,
    getHistory = readConversation,
    send = sendMessage,
    events = new HistoryEvents(),
    getThreads = listThreads,
    sendNow = sendQueuedNow,
    stop = stopMessage,
    open = openTerminal,
    close = closeTerminal,
    restart = restartTerminal,
    getAgentStatuses = agentStatuses,
    usage = createUsage(),
    mcp = createMcp(dir),
    previews = new PagePreviews(),
  } = overrides
  const messages = overrides.messages ?? new AgentMessages(dir, events)
  const closing = new Set<string>()
  const selectAgent = agentSelector(dir, closing)
  const selfRestart = createSelfRestart(dir)
  return createAuth(dir, (id) => events.disconnect(id))
    .get('/approval', (c) => {
      let previous: ReturnType<AgentMessages['current']> | undefined
      return events.subscribe(c.env.session!, c.req.raw.signal, async () => {
        const request = messages.current()
        if (request === previous) return
        previous = request
        return { request }
      })
    })
    .post(
      '/approval',
      validator('json', (body: { id: string; allow: boolean }, c) =>
        typeof body?.id === 'string' && typeof body.allow === 'boolean'
          ? body
          : c.json({ error: 'invalid' }, 400),
      ),
      (c) => {
        const { id, allow } = c.req.valid('json')
        if (!messages.decide(id, allow)) return c.json({ error: 'expired' }, 409)
        return c.json({ ok: true })
      },
    )
    .get('/terminal', selectAgent, (c) => {
      if (c.req.header('Origin') !== new URL(c.req.url).origin)
        return c.json({ error: 'forbidden' }, 403)
      return c.body(null, 204)
    })
    .route(
      '/',
      projectRoutes(dir, closing, { open, close, restart, events, getAgentStatuses, selfRestart }),
    )
    .route('/', selfRestartRoutes(selfRestart))
    .route(
      '/',
      conversationRoutes(dir, selectAgent, {
        events,
        queues: messages.queues,
        exchanges: messages.exchanges,
        getHistory,
        send,
        getThreads,
        sendNow,
        stop,
        previews,
      }),
    )
    .get('/usage', (c) => c.json(usage.list()))
    .post(
      '/usage/refresh',
      validator('json', (body: { manual: boolean }) => ({ manual: body?.manual === true })),
      async (c) => c.json(await usage.refresh(c.req.valid('json').manual)),
    )
    .get(
      '/mcp/:provider',
      validator('param', (param: { provider?: string }, c) =>
        isProvider(param.provider)
          ? { provider: param.provider }
          : c.json({ error: 'プロバイダーを確認してください' }, 400),
      ),
      validator('query', (query: { refresh?: string }) => query),
      async (c) => {
        const { provider } = c.req.valid('param')
        const rawRefresh = c.req.valid('query').refresh
        const refresh = rawRefresh === '1' || rawRefresh === 'true'
        return c.json(await mcp.get(provider, refresh), 200)
      },
    )
    .get('/settings', (c) => c.json(readStartupSettings(dir)))
    .put(
      '/settings',
      validator('json', (body: StartupSettings, c) => {
        if (typeof body?.autoStartAgents !== 'boolean')
          return c.json({ error: '設定を確認してください' }, 400)
        return { autoStartAgents: body.autoStartAgents }
      }),
      (c) => c.json(writeStartupSettings(dir, c.req.valid('json')), 200),
    )
    .get('/core', async (c) => {
      try {
        const status = await getStatus()
        return c.json({ name: status.core.name, version: status.version }, 200)
      } catch (error) {
        console.error(c.req.path, error)
        const reason = error instanceof NotInstalledError ? '未導入' : '状態を取得できません'
        return c.json({ error: reason }, 503)
      }
    })
}

export type Api = ReturnType<typeof createApi>
