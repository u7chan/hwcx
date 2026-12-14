import type { Target } from '../projects/agents'
import { agySession, agyContext } from '../providers/agy'
import { claudeSession } from '../providers/claude'
import { threadPrefix } from '../providers/codex'
import { matchesCommand, prepareCommand } from '../providers/commands'

async function listTerminals() {
  const { terminals } = await Bun.$`hc ls --json --label app=hwcx`.quiet().json()
  return terminals as { name: string; address: string; status: string | null }[]
}

export async function agentStatuses(agents: { id: string }[]) {
  const terminals = await listTerminals()
  const statuses: Record<string, string | null> = {}
  for (const { id } of agents) {
    statuses[id] = terminals.find((t) => t.name === 'hwcx-' + id)?.status ?? null
  }
  return statuses
}

export async function findTerminal(agent: Target) {
  const { cli, cwd } = agent
  const current = (await listTerminals()).find((t) => t.name === agent.name)
  if (current) {
    const info = await Bun.$`hc get --json ${current.address}`.quiet().json()
    if (info.cwd !== cwd || !matchesCommand(agent, info.argv))
      throw new Error('Unexpected terminal')
    if (cli === 'agy') {
      const threadPrefix = await agySession(info.pid, cwd)
      return {
        address: current.address,
        threadPrefix,
        context: threadPrefix ? agyContext(info.title, threadPrefix) : null,
        status: info.status?.app === 'antigravity' ? String(info.status.state) : undefined,
      }
    }
    return {
      address: current.address,
      threadPrefix:
        cli === 'claude' ? await claudeSession(info.pid, cwd) : threadPrefix(info.title),
      status:
        info.status?.app === (cli === 'claude' ? 'claude-code' : 'codex')
          ? String(info.status.state)
          : undefined,
    }
  }
}

async function findOrStart(agent: Target) {
  const { name, cwd } = agent
  const current = await findTerminal(agent)
  if (current) return current.address
  const command = await prepareCommand(agent)
  const result =
    await Bun.$`hc run --json --bg --no-parent --name ${name} --label app=hwcx --cwd ${cwd} -- ${command}`
      .quiet()
      .json()
  return result.address as string
}

export async function closeTerminal(agent: Target, confirmed: string) {
  await pending[agent.id]
  const terminal = await findTerminal(agent)
  if (!terminal) return {}
  const { status, address } = terminal
  if ((status === 'working' || status === 'blocked') && confirmed !== status)
    return { warning: status }
  const result = await Bun.$`hc kill --json ${address}`.quiet().json()
  if (result.state !== 'finished') throw new Error('Terminal still running')
  return {}
}

const pending: Partial<Record<string, Promise<string>>> = {}

export function openTerminal(agent: Target) {
  return (pending[agent.id] ??= findOrStart(agent).finally(() => {
    delete pending[agent.id]
  }))
}

export function connect(params: object = {}) {
  const proc = Bun.spawn(['hc', 'connect'], { stdin: 'pipe', stdout: 'pipe', stderr: 'ignore' })
  proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'hello', params }) + '\n')
  return proc
}
