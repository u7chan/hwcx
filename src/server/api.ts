import { AgentMessages } from './messaging/messages'
import { delegationPromptRoutes } from './messaging/delegation-prompts'
import { favoritePromptRoutes } from './projects/favorite-prompts'
import { DelegationReservations } from './messaging/delegation-reservations'
import { validator } from 'hono/validator'
import { createAuth, publicOrigin } from './auth/auth'
import { HistoryEvents } from './conversation/events'
import { listThreads, readConversation } from './conversation/history'
import { PagePreviews } from './conversation/page-previews'
import { PullRequests } from './conversation/pull-request'
import { conversationRoutes } from './conversation/routes'
import { TemporaryFiles } from './conversation/temporary-files'
import { workspaceRoutes } from './conversation/workspace-routes'
import { ScheduledMessages } from './conversation/scheduled'
import { createMcp } from './mcp/mcp'
import { mcpRoutes } from './mcp/routes'
import { remoteMcpRoutes } from './mcp/remote-routes'
import { Notifier } from './notifications/notifier'
import { notificationRoutes } from './notifications/routes'
import { findTarget, savedAgents } from './projects/agents'
import { createLauncher } from './projects/launch'
import { agentSelector, projectRoutes, workspaceSelector } from './projects/routes'
import { appSettingsRoutes } from './app-settings/routes'
import { saveClaudeCompactionWindow } from './providers/claude-settings'
import { getCatalog } from './providers/models'
import { SlashItems } from './conversation/slash-items'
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
import { createTempUsage } from './temp-usage/temp-usage'
import { tempUsageRoutes } from './temp-usage/routes'
import { isolationRoutes } from './isolation/routes'
import { portRoutes } from './ports/routes'
import { usageRoutes } from './usage/routes'
import { environmentRoutes } from './environment/routes'
import { createUsage } from './usage/usage'
import { systemPromptRoutes } from './system-prompt/routes'
import { selfRestartRoutes } from './self-restart/routes'
import { createSelfRestart } from './self-restart/self-restart'
import { readRuntime } from './runtime/runtime'
import { readIsolatedRuntime } from './runtime/isolated'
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
  reservations: DelegationReservations
  notifier: Notifier
  env: Record<string, string | undefined>
  getAgentTerminals: typeof agentTerminals
  dockerCache: ReturnType<typeof createDockerCache>
  tempUsage: ReturnType<typeof createTempUsage>
  saveStandardCompaction: typeof saveClaudeCompactionWindow
  readCatalog: typeof getCatalog
  slashItems: SlashItems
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
    tempUsage = createTempUsage(),
    saveStandardCompaction = saveClaudeCompactionWindow,
    readCatalog = getCatalog,
    slashItems = new SlashItems(dir),
  } = overrides
  const messages = overrides.messages ?? new AgentMessages(dir, events)
  const scheduled = overrides.scheduled ?? new ScheduledMessages(dir, events, messages.queues, send)
  const launch = createLauncher(dir, open, events)
  const closing = new Set<string>()
  const reservations =
    overrides.reservations ??
    new DelegationReservations(
      dir,
      events,
      launch,
      messages,
      pullRequests,
      scheduled,
      closing,
      close,
    )
  reservations.watchWhilePending()

  let statusUpdate: ReturnType<typeof agentStatuses> | undefined
  function readStatusUpdate() {
    if (!statusUpdate) {
      statusUpdate = getAgentStatuses(savedAgents(dir), dir)
      queueMicrotask(() => {
        statusUpdate = undefined
      })
    }
    return statusUpdate
  }

  const notifier =
    overrides.notifier ??
    new Notifier(
      dir,
      events,
      messages.exchanges,
      pullRequests,
      reservations,
      getHistory,
      readStatusUpdate,
    )
  notifier.watchWhileSubscribed()
  const selectAgent = agentSelector(dir, closing)
  const selectWorkspace = workspaceSelector(dir, closing)
  const temporaryFiles = new TemporaryFiles(async (agentId) => {
    const agent = findTarget(dir, agentId)
    return agent && messages.recordedSession(agent)
  })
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
        readCatalog,
        slashItems,
        getHistory,
        open,
        close,
        restart,
        events,
        getAgentStatuses,
        readStatusUpdate,
        selfRestart,
        messages,
        launch,
        reservations,
      }),
    )
    .route('/', isolationRoutes(dir, { launch, events }))
    .route('/', appSettingsRoutes(dir, saveStandardCompaction))
    .route('/', selfRestartRoutes(selfRestart))
    .route('/', dockerCacheRoutes(onServer, dockerCache))
    .route('/', tempUsageRoutes(onServer, tempUsage))
    .route('/', notificationRoutes(dir, notifier))
    .route('/', portRoutes(dir, env, getAgentTerminals))
    .route('/', remoteMcpRoutes(dir))
    .route('/', delegationPromptRoutes(dir))
    .route('/', favoritePromptRoutes(dir))
    .route('/', environmentRoutes(dir))
    .route(
      '/',
      conversationRoutes(dir, selectAgent, {
        events,
        queues: messages.queues,
        scheduled,
        reservations,
        messages,
        exchanges: messages.exchanges,
        getHistory,
        send,
        getThreads,
        sendNow,
        stop,
        trust,
        pullRequests,
        temporaryFiles,
        slashItems,
      }),
    )
    .route('/', workspaceRoutes(selectWorkspace, { previews, temporaryFiles }))
    .route('/', usageRoutes(usage))
    .route('/', mcpRoutes(mcp))
    .route('/', systemPromptRoutes(dir, env, events))
    .get('/runtime', async (c) => c.json(await readRuntime()))
    .get('/runtime/isolated', async (c) => {
      try {
        return c.json(await readIsolatedRuntime(), 200)
      } catch (error) {
        console.error(c.req.path, error)
        return c.json({ error: '隔離環境を取得できません' }, 503)
      }
    })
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
