import { AgentMessages } from './messaging/messages'
import { delegationPromptRoutes } from './messaging/delegation-prompts'
import { validator } from 'hono/validator'
import type { McpToggleRequest } from '../shared/mcp'
import { isProvider, providerLabels } from '../shared/project'
import { createAuth, publicOrigin } from './auth/auth'
import { HistoryEvents } from './conversation/events'
import { listThreads, readConversation } from './conversation/history'
import { PagePreviews } from './conversation/page-previews'
import { PullRequests } from './conversation/pull-request'
import { conversationRoutes } from './conversation/routes'
import { ScheduledMessages } from './conversation/scheduled'
import { createMcp } from './mcp/mcp'
import { remoteMcpRoutes } from './mcp/remote-routes'
import { Notifier } from './notifications/notifier'
import { notificationRoutes } from './notifications/routes'
import { agentSelector, projectRoutes, workspaceSelector } from './projects/routes'
import { readStartupSettings, writeStartupSettings, type StartupSettings } from './projects/startup'
import { sendQueuedNow, sendMessage, stopMessage, trustFolder } from './terminal/messages'
import { NotInstalledError, requireHc } from './terminal/installation'
import {
  agentStatuses,
  agentTerminals,
  closeTerminal,
  openTerminal,
  restartTerminal,
} from './terminal/terminal'
import { createDockerCache } from './docker-cache/docker-cache'
import { dockerCacheRoutes } from './docker-cache/routes'
import { portRoutes } from './ports/routes'
import { createUsage } from './usage/usage'
import {
  availableEnvironment,
  normalizeSystemPrompt,
  readSystemPromptSettings,
  writeSystemPromptSettings,
} from './system-prompt/system-prompt'
import { selfRestartRoutes } from './self-restart/routes'
import { createSelfRestart } from './self-restart/self-restart'
import type { SystemPromptSettings } from '../shared/system-prompt'
import { readRuntime } from './runtime/runtime'
import { readHostLoad } from './host-load/host-load'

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
  trust: typeof trustFolder
  open: typeof openTerminal
  close: typeof closeTerminal
  restart: typeof restartTerminal
  getAgentStatuses: typeof agentStatuses
  usage: ReturnType<typeof createUsage>
  mcp: ReturnType<typeof createMcp>
  previews: PagePreviews
  pullRequests: PullRequests
  scheduled: ScheduledMessages
  notifier: Notifier
  env: Record<string, string | undefined>
  getAgentTerminals: typeof agentTerminals
  dockerCache: ReturnType<typeof createDockerCache>
}

function parseMcpToggleRequest(body: unknown): McpToggleRequest | null {
  if (!body || typeof body !== 'object') return null
  const record = body as Record<string, unknown>
  if (typeof record.enabled !== 'boolean') return null
  if (record.target === 'connectors') {
    return { target: 'connectors', enabled: record.enabled }
  }
  if (
    record.target === 'server' &&
    (record.source === 'user' || record.source === 'connector') &&
    typeof record.id === 'string' &&
    record.id.length > 0 &&
    record.id.length <= 200 &&
    !/\p{Cc}/u.test(record.id) &&
    !(record.source === 'connector' && record.id === '_default')
  ) {
    return {
      target: 'server',
      source: record.source,
      id: record.id,
      enabled: record.enabled,
    }
  }
  return null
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
    trust = trustFolder,
    open = openTerminal,
    close = closeTerminal,
    restart = restartTerminal,
    getAgentStatuses = agentStatuses,
    usage = createUsage(),
    mcp = createMcp(dir),
    previews = new PagePreviews(),
    pullRequests = new PullRequests(),
    env = process.env,
    getAgentTerminals = agentTerminals,
    dockerCache = createDockerCache(),
  } = overrides
  const messages = overrides.messages ?? new AgentMessages(dir, events)
  const scheduled = overrides.scheduled ?? new ScheduledMessages(dir, events, messages.queues, send)
  const notifier = overrides.notifier ?? new Notifier(dir, events, getAgentStatuses)
  const closing = new Set<string>()
  const selectAgent = agentSelector(dir, closing)
  const selectWorkspace = workspaceSelector(dir, closing)
  const onServer = env.HWCX_SERVER === '1'
  const selfRestart = createSelfRestart(dir, onServer)
  return createAuth(dir, (id) => {
    events.disconnect(id)
    notifier.unsubscribe(id)
  })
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
      if (c.req.header('Origin') !== publicOrigin(c)) return c.json({ error: 'forbidden' }, 403)
      return c.body(null, 204)
    })
    .route(
      '/',
      projectRoutes(dir, closing, {
        open,
        close,
        restart,
        events,
        getAgentStatuses,
        selfRestart,
        messages,
      }),
    )
    .route('/', selfRestartRoutes(selfRestart))
    .route('/', dockerCacheRoutes(onServer, dockerCache))
    .route('/', notificationRoutes(dir, notifier))
    .route('/', portRoutes(dir, env, getAgentTerminals))
    .route('/', remoteMcpRoutes(dir))
    .route('/', delegationPromptRoutes(dir))
    .route(
      '/',
      conversationRoutes(dir, selectAgent, selectWorkspace, {
        events,
        queues: messages.queues,
        scheduled,
        exchanges: messages.exchanges,
        getHistory,
        send,
        getThreads,
        sendNow,
        stop,
        trust,
        previews,
        pullRequests,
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
    .put(
      '/mcp/:provider',
      validator('param', (param: { provider?: string }, c) =>
        param.provider === 'codex' || param.provider === 'claude'
          ? { provider: param.provider as 'codex' | 'claude' }
          : c.json({ error: 'このプロバイダーの切り替えには未対応です' }, 400),
      ),
      validator('json', (body: McpToggleRequest, c) => {
        const parsed = parseMcpToggleRequest(body)
        return parsed ?? c.json({ error: '設定を確認してください' }, 400)
      }),
      async (c) => {
        const { provider } = c.req.valid('param')
        const result = await mcp.toggle(provider, c.req.valid('json'))
        if (!result.ok) {
          const message =
            result.error === 'not-installed'
              ? `${providerLabels[provider]} が未導入です`
              : 'MCP の設定を変更できませんでした'
          return c.json({ error: message }, result.error === 'not-installed' ? 503 : 500)
        }
        return c.json({ ok: true }, 200)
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
    .get('/system-prompt', (c) =>
      c.json({ ...readSystemPromptSettings(dir), environment: availableEnvironment(env) }),
    )
    .put(
      '/system-prompt',
      validator('json', (body: SystemPromptSettings, c) => {
        const text = normalizeSystemPrompt(body?.text)
        if (text === undefined) return c.json({ error: '本文を確認してください' }, 400)
        if (typeof body.includeEnvironment !== 'boolean')
          return c.json({ error: '設定を確認してください' }, 400)
        return { text, includeEnvironment: body.includeEnvironment }
      }),
      (c) => {
        const settings = c.req.valid('json')
        writeSystemPromptSettings(dir, settings)
        events.changed()
        return c.json(settings, 200)
      },
    )
    .get('/runtime', async (c) => c.json(await readRuntime()))
    .get('/host-load', (c) => c.json(readHostLoad()))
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
