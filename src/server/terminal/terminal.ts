import { launchedAgySystemPrompt, messagingOptions } from '../messaging/config'
import type { Agent, AgentStatus, AgentStatuses } from '../../shared/project'
import { authDir } from '../auth/credentials'
import {
  matchesIsolatedCommand,
  prepareIsolatedCommand,
  removeContainer,
} from '../isolation/container'
import { isolatedDir } from '../isolation/paths'
import { agentIdOfTerminal, terminalName } from '../projects/agent-id'
import { forgetUnsentTask, type Target } from '../projects/agents'
import { readAgentSession, resumableSavedSession, syncAgentSession } from '../projects/sessions'
import { providerOf } from '../providers/providers'
import { readAppSettings } from '../app-settings/app-settings'
import { matchesCommand, prepareCommand } from '../providers/commands'
import {
  readSystemPrompt,
  splitSystemPromptArgs,
  systemPromptOutdated,
} from '../system-prompt/system-prompt'
import { isHcInstalled, requireCli, requireHc } from './installation'

export const startupMs = 5000

export const startingConversations = new Set<string>()
const restarting = new Set<string>()
const pending: Partial<Record<string, Promise<string>>> = {}

export function isRestarting(id: string) {
  return restarting.has(id)
}

export function isStartingTerminal(id: string) {
  return restarting.has(id) || id in pending || startingConversations.has(id)
}

function isStarting(info: { created_ms: number; status?: { state: string } | null }) {
  return info.status?.state !== 'blocked' && Date.now() - info.created_ms < startupMs
}

export async function listTerminals() {
  requireHc()
  const { terminals } = await Bun.$`hc ls --json --label app=hwcx`.quiet().json()
  return terminals as { name: string; address: string; status?: string | null }[]
}

export type AgentTerminal = { agentId: string; address: string; pid: number; createdMs: number }

export async function agentTerminals(): Promise<AgentTerminal[]> {
  if (!isHcInstalled()) return []
  const terminals = await listTerminals()
  return Promise.all(
    terminals.map(async ({ name, address }) => {
      const info = await Bun.$`hc get --json ${address}`.quiet().json()
      return {
        agentId: agentIdOfTerminal(name),
        address,
        pid: info.pid,
        createdMs: info.created_ms,
      }
    }),
  )
}

type ReportedStatus = {
  cwd: string
  status?: { state: string; msg?: string } | null
  status_ms?: number | null
}

type Runner = Pick<Target, 'id' | 'cli' | 'isolation'>

export async function currentTurn(agent: Runner, info: ReportedStatus, session?: string) {
  const { state = null, msg = '' } = info.status ?? {}
  const { runsOnlyBackgroundTasks, turnTimes } = providerOf(agent)
  const times = session ? await turnTimes?.(session, info.cwd) : undefined
  const repliedAtMs = times?.repliedAtMs
  const reported = {
    state,
    sinceMs: info.status_ms ?? undefined,
    repliedAtMs,
    onlyBackgroundTasks: false,
  }
  if (state !== 'working') return reported
  if (runsOnlyBackgroundTasks?.(msg))
    return { ...reported, state: 'done', sinceMs: repliedAtMs, onlyBackgroundTasks: true }
  const sinceMs =
    reported.sinceMs && Math.max(reported.sinceMs, times?.promptedAtMs ?? reported.sinceMs)
  return { ...reported, sinceMs }
}

async function terminalStatus(
  terminal: Awaited<ReturnType<typeof listTerminals>>[number] | undefined,
  { id, provider, isolation }: Agent,
  dir?: string,
): Promise<AgentStatus> {
  if (!terminal) return { state: 'stopped' }
  const reported = terminal.status ?? null
  if (reported && !['idle', 'working', 'done'].includes(reported)) return { state: reported }
  try {
    const info = await Bun.$`hc get --json ${terminal.address}`.quiet().json()
    const runner = {
      id,
      cli: provider,
      ...(isolation ? { isolation: { ...isolation, dir: isolatedDir(dir ?? authDir, id) } } : {}),
    }
    const definition = providerOf(runner)
    const session = await definition.session(info, info.cwd)
    const { state, sinceMs } =
      info.status?.state === reported
        ? await currentTurn(runner, info, session)
        : { state: reported }
    const since = (state === 'working' || state === 'done') && sinceMs ? { sinceMs } : {}
    if (dir && session)
      await syncAgentSession(dir, id, info.cwd, session, definition.resumableThread)
    const prompted = isolation && session && (await definition.prompted?.(session, info.cwd))
    if (dir && prompted && isolation.unsentTask) forgetUnsentTask(dir, id)
    const title = session ? await definition.title?.(session, info.cwd) : null
    const titled = title ? { title } : {}
    const launchedPrompt =
      provider === 'agy'
        ? launchedAgySystemPrompt(id, dir)
        : splitSystemPromptArgs(info.argv).launchedPrompt
    const outdated =
      session && !isolation
        ? systemPromptOutdated(
            readSystemPrompt(dir),
            launchedPrompt,
            await definition.recordedSystemPrompt?.(session, info.cwd),
          )
        : undefined
    const prompt = {
      ...(outdated ? { systemPromptOutdated: outdated } : {}),
      ...(prompted ? { prompted } : {}),
    }
    if (state === 'working') return { state, ...since, ...titled, ...prompt }
    if (!session && state !== 'done') return { state: isStarting(info) ? 'starting' : 'confirm' }
    const cacheExpiresAt = session ? await definition.cacheExpiry?.(session, info.cwd) : null
    return { state, ...since, ...titled, ...prompt, ...(cacheExpiresAt ? { cacheExpiresAt } : {}) }
  } catch {}
  return { state: reported }
}

export async function agentStatuses(agents: Agent[], dir?: string): Promise<AgentStatuses> {
  const terminals = await listTerminals()
  return Object.fromEntries(
    await Promise.all(
      agents.map(async (agent) => [
        agent.id,
        isStartingTerminal(agent.id)
          ? { state: 'starting' }
          : await terminalStatus(
              terminals.find((t) => t.name === terminalName(agent.id)),
              agent,
              dir,
            ),
      ]),
    ),
  )
}

async function namedTerminal(agent: Target) {
  const current = (await listTerminals()).find((t) => t.name === agent.name)
  if (!current) return
  const info = await Bun.$`hc get --json ${current.address}`.quiet().json()
  return { address: current.address, info }
}

async function providerTurn(
  agent: Target,
  info: ReportedStatus & { status?: { app?: string } | null },
  session?: string,
) {
  const turn = await currentTurn(agent, info, session)
  return info.status?.app === providerOf(agent).statusApp ? turn : { ...turn, state: null }
}

export async function findTerminal(agent: Target) {
  const { cwd } = agent
  const current = await namedTerminal(agent)
  if (current) {
    const { info } = current
    const matches = agent.isolation ? matchesIsolatedCommand : matchesCommand
    if (info.cwd !== cwd || !matches(agent, info.argv)) throw new Error('Unexpected terminal')
    const provider = providerOf(agent)
    const threadPrefix = await provider.session(info, cwd)
    const { state, sinceMs, repliedAtMs, onlyBackgroundTasks } = await providerTurn(
      agent,
      info,
      threadPrefix,
    )
    return {
      address: current.address,
      ...(sinceMs ? { statusSinceMs: sinceMs } : {}),
      ...(repliedAtMs ? { repliedAtMs } : {}),
      ...(onlyBackgroundTasks ? { onlyBackgroundTasks } : {}),
      ...(typeof info.turn === 'number' ? { completedTurns: Number(info.turn) } : {}),
      threadPrefix,
      starting: !threadPrefix && isStarting(info),
      selection: threadPrefix ? provider.modelFromTitle?.(info.title, threadPrefix) : undefined,
      context: threadPrefix && provider.context ? provider.context(info.title, threadPrefix) : null,
      status: state ?? undefined,
    }
  }
}

async function findOrStart(agent: Target, resumedThread?: string | null, dir?: string) {
  const { name, cwd } = agent
  const current = await findTerminal(agent)
  if (current) return current.address
  await requireCli(agent.cli)
  const thread =
    resumedThread === undefined
      ? dir
        ? await resumableSavedSession(dir, agent)
        : undefined
      : (resumedThread ?? undefined)
  const command = agent.isolation
    ? await prepareIsolatedCommand(agent, thread, dir)
    : await prepareCommand(
        agent,
        thread,
        messagingOptions(agent, true),
        readSystemPrompt(dir),
        String(readAppSettings(dir).postponedCompactionWindow),
      )
  const result =
    await Bun.$`hc run --json --bg --no-parent --name ${name} --label app=hwcx --cwd ${cwd} -- ${command}`
      .quiet()
      .json()
  return result.address as string
}

export async function closeTerminal(agent: Target, confirmed: string, expectedAddress?: string) {
  if (!isHcInstalled()) return expectedAddress ? { warning: 'changed' } : {}
  await pending[agent.id]
  const terminal = await namedTerminal(agent)
  if (expectedAddress && (terminal?.address !== expectedAddress || terminal.info.turn))
    return { warning: 'changed' }
  if (!terminal) {
    if (agent.isolation) await removeContainer(agent)
    return {}
  }
  const { info, address } = terminal
  const { state: status } = await providerTurn(agent, info)
  if (expectedAddress && status === 'done') return { warning: 'changed' }
  if ((status === 'working' || status === 'blocked') && confirmed !== status)
    return { warning: status }
  const result = await Bun.$`hc kill --json ${address}`.quiet().json()
  if (result.state !== 'finished') throw new Error('Terminal still running')
  if (agent.isolation) await removeContainer(agent)
  return {}
}

export function openTerminal(agent: Target, resumedThread?: string | null, dir?: string) {
  return (pending[agent.id] ??= findOrStart(agent, resumedThread, dir).finally(() => {
    delete pending[agent.id]
  }))
}

export async function restartTerminal(
  agent: Target,
  resume?: { address: string; thread: string },
  dir?: string,
  updateSettings: () => Target = () => agent,
) {
  if (isRestarting(agent.id)) return 'busy'
  restarting.add(agent.id)
  try {
    await pending[agent.id]
    const terminal = await findTerminal(agent)
    if (terminal?.starting) return 'busy'
    if (resume && terminal?.address !== resume.address) return 'busy'
    const { sendsToUnknownConversation, resumableThread } = providerOf(agent)
    const mayBeNewConversation = !!terminal && sendsToUnknownConversation
    const saved = dir && !mayBeNewConversation ? readAgentSession(dir, agent.id) : undefined
    const current = terminal?.threadPrefix ?? saved
    const thread = resume ? resume.thread : current && (await resumableThread(current, agent.cwd))
    const { warning } = await closeTerminal(agent, '')
    if (warning) return 'busy'
    const address = await openTerminal(updateSettings(), thread || null, dir)
    return { address, resumed: !!thread }
  } finally {
    restarting.delete(agent.id)
  }
}

export function connect(params: object = {}) {
  const proc = Bun.spawn(['hc', 'connect'], { stdin: 'pipe', stdout: 'pipe', stderr: 'ignore' })
  proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'hello', params }) + '\n')
  return proc
}
