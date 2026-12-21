import { readFileSync, readlinkSync, statSync } from 'node:fs'
import type { PreviewPort } from '../../shared/ports'
import type { Project } from '../../shared/project'
import type { AgentTerminal } from '../terminal/terminal'

export type PortRange = { first: number; last: number }
type Listener = { port: number; pid: number; name: string }
type ProcessInfo = { ppid: number; pgid: number; elapsedSeconds: number }
type Processes = Map<number, ProcessInfo>

const stopTimeoutMs = 3000
const stopPollMs = 100
const elapsedSecondsRoundingMs = 1000

export function parsePortRange(value: string | undefined): PortRange | undefined {
  const match = value?.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/)
  if (!match) return
  const first = Number(match[1])
  const last = Number(match[2] ?? match[1])
  return first <= last && last <= 65535 ? { first, last } : undefined
}

export function parseListeners(output: string, { first, last }: PortRange): Listener[] {
  const found = new Map<string, Listener>()
  for (const line of output.split('\n')) {
    const localAddress = line.trim().split(/\s+/)[3] ?? ''
    const port = Number(localAddress.match(/:(\d+)$/)?.[1])
    if (!(port >= first && port <= last)) continue
    for (const [, name = '', pid] of line.matchAll(/\("([^"]*)",pid=(\d+)/g))
      found.set(`${port}/${pid}`, { port, pid: Number(pid), name })
  }
  return [...found.values()]
}

export function parseProcesses(output: string): Processes {
  const processes: Processes = new Map()
  for (const line of output.trim().split('\n')) {
    const [pid = 0, ppid = 0, pgid = 0, elapsedSeconds = 0] = line.trim().split(/\s+/).map(Number)
    if (pid) processes.set(pid, { ppid, pgid, elapsedSeconds })
  }
  return processes
}

function ancestors(pid: number, processes: Processes) {
  const chain: number[] = []
  let parent = processes.get(pid)?.ppid
  while (parent && parent > 1 && !chain.includes(parent)) {
    chain.push(parent)
    parent = processes.get(parent)?.ppid
  }
  return chain
}

function descendants(pid: number, processes: Processes) {
  const found: number[] = []
  const parents = [pid]
  while (parents.length) {
    const parent = parents.shift()
    for (const [child, { ppid }] of processes)
      if (ppid === parent && !found.includes(child)) {
        found.push(child)
        parents.push(child)
      }
  }
  return found
}

function isOwnProcess(pid: number) {
  try {
    return statSync(`/proc/${pid}`).uid === process.getuid?.()
  } catch {
    return false
  }
}

function commandLine(pid: number) {
  try {
    return readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').filter(Boolean).join(' ')
  } catch {
    return ''
  }
}

function hcTerminalAddress(pid: number) {
  try {
    const entry = readFileSync(`/proc/${pid}/environ`, 'utf8')
      .split('\0')
      .find((line) => line.startsWith('HC_TERMINAL_ID='))
    return entry?.slice('HC_TERMINAL_ID='.length)
  } catch {
    return undefined
  }
}

function workingFolder(pid: number) {
  try {
    return readlinkSync(`/proc/${pid}/cwd`)
  } catch {
    return ''
  }
}

async function snapshot(range: PortRange) {
  const [sockets, table] = await Promise.all([
    Bun.$`ss -ltnpH`.quiet().text(),
    Bun.$`ps -eo pid=,ppid=,pgid=,etimes=`.quiet().text(),
  ])
  const listeners = parseListeners(sockets, range).filter(
    ({ pid }) => pid !== process.pid && isOwnProcess(pid),
  )
  return { listeners, processes: parseProcesses(table) }
}

function worktreeContaining(projects: Project[], cwd: string) {
  let found: { projectId: string; worktreeId: string; length: number } | undefined
  for (const project of projects)
    for (const tree of project.worktrees) {
      const inside = cwd === tree.path || cwd.startsWith(tree.path + '/')
      if (inside && tree.path.length > (found?.length ?? -1))
        found = { projectId: project.id, worktreeId: tree.id, length: tree.path.length }
    }
  return found && { projectId: found.projectId, worktreeId: found.worktreeId }
}

function launchedBy(
  pid: number,
  startedAtMs: number,
  processes: Processes,
  terminals: AgentTerminal[],
) {
  for (const parent of ancestors(pid, processes)) {
    const terminal = terminals.find((item) => item.pid === parent)
    if (terminal) return terminal.agentId
  }
  const address = hcTerminalAddress(pid)
  return terminals.find(
    (item) => item.address === address && item.createdMs <= startedAtMs + elapsedSecondsRoundingMs,
  )?.agentId
}

export async function listPreviewPorts(
  range: PortRange,
  terminals: AgentTerminal[],
  projects: Project[],
): Promise<PreviewPort[]> {
  const { listeners, processes } = await snapshot(range)
  const now = Date.now()
  return listeners
    .map(({ port, pid, name }) => {
      const cwd = workingFolder(pid)
      const startedAtMs = now - (processes.get(pid)?.elapsedSeconds ?? 0) * 1000
      const agentId = launchedBy(pid, startedAtMs, processes, terminals)
      const project = projects.find((item) => item.agents.some((agent) => agent.id === agentId))
      const agent = project?.agents.find((item) => item.id === agentId)
      const place =
        project && agent
          ? { agentId: agent.id, projectId: project.id, worktreeId: agent.worktreeId }
          : worktreeContaining(projects, cwd)
      return {
        port,
        pid,
        name,
        command: commandLine(pid) || name,
        cwd,
        startedAtMs,
        ...place,
      }
    })
    .toSorted((a, b) => a.port - b.port || a.pid - b.pid)
}

function sendSignal(target: number, signal: NodeJS.Signals | 0) {
  try {
    process.kill(target, signal)
    return true
  } catch {
    return false
  }
}

export async function stopPreviewPort(
  range: PortRange,
  terminals: AgentTerminal[],
  port: number,
  pid: number,
) {
  const { listeners, processes } = await snapshot(range)
  if (!listeners.some((item) => item.port === port && item.pid === pid)) return false
  const untouchable = new Set([process.pid, ...ancestors(process.pid, processes)])
  for (const { pid: root } of terminals)
    for (const kept of [root, ...ancestors(root, processes)]) untouchable.add(kept)
  const pgid = processes.get(pid)?.pgid ?? 0
  const group = [...processes].filter(([, info]) => info.pgid === pgid).map(([member]) => member)
  const stopsGroup = pgid > 1 && !group.some((member) => untouchable.has(member))
  const targets = stopsGroup
    ? [-pgid]
    : [pid, ...descendants(pid, processes)].filter((member) => !untouchable.has(member))
  for (const target of targets) sendSignal(target, 'SIGTERM')
  for (let waited = 0; waited < stopTimeoutMs; waited += stopPollMs) {
    if (!targets.some((target) => sendSignal(target, 0))) return true
    await Bun.sleep(stopPollMs)
  }
  for (const target of targets) sendSignal(target, 'SIGKILL')
  return true
}
