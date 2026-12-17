import type { Target } from '../projects/agents'
import type { HistoryEvents } from '../conversation/events'
import { claudeRejectedCommand } from '../providers/claude'
import {
  codexConversationLocked,
  codexRejectedCommand,
  threadPrefixFromTitle,
} from '../providers/codex'
import { providers } from '../providers/providers'
import { isSlashCommand } from '../../shared/slash-command'
import { connect, findTerminal, restartTerminal } from './terminal'

type SendResult =
  'sent' | 'queued' | 'working' | 'blocked' | 'unavailable' | 'changed' | 'unknownCommand'

const claudeRejectionRecordedMs = 500
const delivering = new Set<string>()

function readScreen(address: string) {
  return Bun.$`hc read ${address}`.quiet().text()
}

async function pressKeys(address: string, ...keys: string[]) {
  await Bun.$`hc keys --json ${address} ${keys}`.quiet()
}

function submitText(address: string, text: string, onlyWhenIdle: boolean) {
  const proc = connect()
  const request = {
    jsonrpc: '2.0',
    id: 2,
    method: 'terminal.send',
    params: { terminal: address, text, if: onlyWhenIdle ? 'idle' : undefined },
  }
  async function submit() {
    proc.stdin.write(JSON.stringify(request) + '\n')
    await proc.stdin.flush()
    return readSendResult(proc)
  }
  return {
    reply: submit(),
    close() {
      proc.stdin.end()
      proc.kill()
    },
  }
}

const hcTerminal = {
  find: findTerminal,
  restart: restartTerminal,
  readScreen,
  pressKeys,
  submitText,
}
type Terminal = typeof hcTerminal

export async function sendQueuedNow(agent: Target, expected: string) {
  const target = await findTerminal(agent)
  if (target?.status !== 'working' || target.threadPrefix !== expected) return false
  if (agent.cli === 'agy') {
    const { outcome } = await Bun.$`hc interrupt --json --timeout 5 ${target.address}`
      .quiet()
      .json()
    if (outcome !== 'stopped') throw new Error('Interrupt unconfirmed')
    const current = await findTerminal(agent)
    if (
      current?.address !== target.address ||
      current.threadPrefix !== expected ||
      current.status !== 'idle'
    )
      throw new Error('Draft unavailable')
    await pressKeys(target.address, 'enter')
  } else if (agent.cli === 'claude') {
    await pressKeys(target.address, 'ctrl+enter')
  } else return false
  return true
}

export async function stopMessage(agent: Target, expected: string, returnedText: string) {
  const target = await findTerminal(agent)
  if (target?.status !== 'working' || target.threadPrefix !== expected) return 'changed'
  const { outcome } = await Bun.$`hc interrupt --json --timeout 5 ${target.address}`.quiet().json()
  if (outcome !== 'stopped') return 'unconfirmed'
  if (returnedText) {
    const clearEachLine = returnedText.split('\n').flatMap(() => ['ctrl+u', 'backspace'])
    await pressKeys(target.address, ...clearEachLine)
  }
  return 'stopped'
}

export async function sendMessage(
  text: string,
  events: HistoryEvents,
  expected: string | undefined,
  agent: Target,
  terminal: Terminal = hcTerminal,
): Promise<SendResult> {
  if (delivering.has(agent.id)) return 'working'
  delivering.add(agent.id)
  try {
    return await deliver(text, events, expected, agent, terminal)
  } finally {
    delivering.delete(agent.id)
  }
}

async function rejectedCommand(
  text: string,
  sentAtMs: number,
  agent: Target,
  target: { address: string; threadPrefix?: string },
  terminal: Terminal,
) {
  const command = text.trim().split(/\s/)[0]!
  if (agent.cli === 'claude' && target.threadPrefix) {
    await Bun.sleep(claudeRejectionRecordedMs)
    return claudeRejectedCommand(target.threadPrefix, agent.cwd, command, sentAtMs)
  }
  if (agent.cli !== 'codex') return false
  const screen = await terminal.readScreen(target.address)
  if (!codexRejectedCommand(screen, command)) return false
  await terminal.pressKeys(target.address, 'ctrl+c')
  return true
}

async function deliver(
  text: string,
  events: HistoryEvents,
  expected: string | undefined,
  agent: Target,
  terminal: Terminal,
): Promise<SendResult> {
  const { cli } = agent
  const target = await terminal.find(agent)
  if (target?.status === 'blocked') return 'blocked'
  const working = target?.status === 'working'
  if (working && isSlashCommand(text)) return 'working'
  if (!working && target?.status !== 'idle' && target?.status !== 'done') return 'unavailable'
  const switching = text === '/new' || text.startsWith('/resume ')
  if (
    cli !== 'codex' &&
    !expected &&
    !(providers[cli].startsConversationFromGui && switching && !target.threadPrefix)
  )
    return 'changed'
  if (expected && target.threadPrefix !== expected) return 'changed'
  const resumeId = text.startsWith('/resume ') ? text.slice('/resume '.length) : undefined
  if (resumeId && target.threadPrefix && resumeId.startsWith(target.threadPrefix)) return 'sent'
  if (cli === 'codex' && resumeId) {
    const screen = await terminal.readScreen(target.address)
    if (codexConversationLocked(screen)) {
      const result = await terminal.restart(agent, { address: target.address, thread: resumeId })
      return result === 'restarted' ? 'sent' : 'changed'
    }
  }
  const sentAtMs = Date.now()
  const { reply, close } = terminal.submitText(target.address, text, target.status === 'idle')
  try {
    if (text !== '/clear' && !switching) {
      const result = await reply
      if (result !== 'sent') return result
      if (working) return 'queued'
      return isSlashCommand(text) &&
        (await rejectedCommand(text, sentAtMs, agent, target, terminal))
        ? 'unknownCommand'
        : 'sent'
    }
    if (cli !== 'codex') {
      const result = await reply
      if (result !== 'sent') return result
      const next = await terminal.find(agent)
      return next?.address === target.address &&
        next.threadPrefix &&
        (resumeId ? next.threadPrefix === resumeId : next.threadPrefix !== target.threadPrefix)
        ? 'sent'
        : 'changed'
    }
    const changed = new Promise<SendResult>((resolve) => {
      events.onTitle.set(target.address, (title) => {
        const next = threadPrefixFromTitle(title)
        if (next && next !== target.threadPrefix) resolve('sent')
      })
    })
    const result = await Promise.race([changed, reply])
    if (result !== 'sent') return result
    const current = await terminal.find(agent)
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
    close()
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
