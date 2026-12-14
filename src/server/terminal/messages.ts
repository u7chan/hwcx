import type { Target } from '../projects/agents'
import type { HistoryEvents } from '../conversation/events'
import { threadPrefix } from '../providers/codex'
import { connect, findTerminal } from './terminal'

type SendResult = 'sent' | 'working' | 'blocked' | 'unavailable' | 'changed'
const delivering = new Set<string>()

export async function stopMessage(agent: Target, expected: string) {
  const target = await findTerminal(agent)
  if (target?.status !== 'working' || target.threadPrefix !== expected) return 'changed'
  const { outcome } = await Bun.$`hc interrupt --json --timeout 5 ${target.address}`.quiet().json()
  return outcome === 'stopped' ? 'stopped' : 'unconfirmed'
}

export async function sendMessage(
  text: string,
  events: HistoryEvents,
  expected: string | undefined,
  agent: Target,
): Promise<SendResult> {
  if (delivering.has(agent.id)) return 'working'
  delivering.add(agent.id)
  try {
    return await deliver(text, events, expected, agent)
  } finally {
    delivering.delete(agent.id)
  }
}

async function deliver(
  text: string,
  events: HistoryEvents,
  expected: string | undefined,
  agent: Target,
): Promise<SendResult> {
  const { cli } = agent
  const target = await findTerminal(agent)
  if (target?.status === 'working' || target?.status === 'blocked') return target.status
  if (target?.status !== 'idle' && target?.status !== 'done') return 'unavailable'
  const switching = text === '/new' || text.startsWith('/resume ')
  if (cli !== 'codex' && !expected && !(cli === 'agy' && switching && !target.threadPrefix))
    return 'changed'
  if (expected && target.threadPrefix !== expected) return 'changed'
  const resumeId = text.startsWith('/resume ') ? text.slice('/resume '.length) : undefined
  if (resumeId && target.threadPrefix && resumeId.startsWith(target.threadPrefix)) return 'sent'
  // hc only supports idle/working as conditions. It still rejects blocked dialogs without force.
  const request = {
    jsonrpc: '2.0',
    id: 2,
    method: 'terminal.send',
    params: { terminal: target.address, text, if: target.status === 'idle' ? 'idle' : undefined },
  }
  const proc = connect()
  try {
    proc.stdin.write('{"jsonrpc":"2.0","id":1,"method":"hello","params":{}}\n')
    proc.stdin.write(JSON.stringify(request) + '\n')
    await proc.stdin.flush()
    const reply = readSendResult(proc)
    if (text !== '/clear' && !switching) return await reply
    // Slash commands don't start a model turn, so hc otherwise waits five seconds.
    if (cli !== 'codex') {
      const result = await reply
      if (result !== 'sent') return result
      const next = await findTerminal(agent)
      return next?.address === target.address &&
        next.threadPrefix &&
        (resumeId ? next.threadPrefix === resumeId : next.threadPrefix !== target.threadPrefix)
        ? 'sent'
        : 'changed'
    }
    const changed = new Promise<SendResult>((resolve) => {
      events.onTitle.set(target.address, (title) => {
        const next = threadPrefix(title)
        if (next && next !== target.threadPrefix) resolve('sent')
      })
    })
    const result = await Promise.race([changed, reply])
    if (result !== 'sent') return result
    const current = await findTerminal(agent)
    if (resumeId)
      return current?.threadPrefix &&
        current.address === target.address &&
        resumeId.startsWith(current.threadPrefix)
        ? 'sent'
        : 'changed'
    return current?.threadPrefix && current.threadPrefix !== target.threadPrefix
      ? 'sent'
      : 'unavailable'
  } finally {
    if (cli === 'codex') events.onTitle.delete(target.address)
    proc.stdin.end()
    proc.kill()
  }
}

async function readSendResult(proc: ReturnType<typeof connect>): Promise<SendResult> {
  let buffer = ''
  for await (const chunk of proc.stdout.pipeThrough(new TextDecoderStream())) {
    buffer += chunk
    const lines = buffer.split('\n')
    buffer = lines.pop()!
    for (const line of lines) {
      const reply = JSON.parse(line)
      if (reply.id !== 2) continue
      if (reply.result) return 'sent'
      if (reply.error?.data?.kind === 'blocked') return 'blocked'
      if (reply.error?.data?.kind === 'status_mismatch') return 'changed'
      throw new Error('hc send failed')
    }
  }
  throw new Error('hc disconnected')
}
