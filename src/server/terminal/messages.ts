import type { Target } from '../projects/agents'
import type { HistoryEvents } from '../conversation/events'
import { claudeHomeOf, claudeRejectedCommand, claudeReturnedCompact } from '../providers/claude'
import {
  codexConversationLocked,
  codexRejectedCommand,
  threadPrefixFromTitle,
} from '../providers/codex'
import { providerOf, providers } from '../providers/providers'
import { isSlashCommand } from '../../shared/slash-command'
import {
  connect,
  findTerminal,
  restartTerminal,
  startingConversations,
  startupMs,
} from './terminal'
import { selectsTrust, showsTrustPrompt } from './trust'

type SendResult =
  'sent' | 'queued' | 'working' | 'blocked' | 'unavailable' | 'changed' | 'unknownCommand'

const claudeRejectionRecordedMs = 500
const claudePromptRestoreMs = 250
const switchCheckIntervalMs = 200
const maxSwitchChecks = 25
const trustRedrawMs = 200
const maxTrustMoves = 3
const delivering = new Set<string>()

export function readScreen(address: string) {
  return Bun.$`hc read ${address}`.quiet().text()
}

async function pressKeys(address: string, ...keys: string[]) {
  await Bun.$`hc keys --json ${address} ${keys}`.quiet()
}

async function interrupt(address: string) {
  const { outcome } = await Bun.$`hc interrupt --json --timeout 5 ${address}`.quiet().json()
  return outcome === 'stopped'
}

async function readMessages(agent: Target, threadPrefix: string) {
  const history = await providerOf(agent).readHistory(threadPrefix, agent, false)
  return history?.messages ?? []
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
  interrupt,
  readScreen,
  readMessages,
  pressKeys,
  submitText,
  sleep: Bun.sleep,
}
type Terminal = typeof hcTerminal

export async function sendQueuedNow(
  agent: Target,
  expected: string,
  terminal: Terminal = hcTerminal,
) {
  const target = await terminal.find(agent)
  if (target?.status !== 'working' || target.threadPrefix !== expected) return false
  const { sendQueuedNowKey, returnsQueuedTextOnInterrupt } = providers[agent.cli]
  if (!sendQueuedNowKey) return false
  if (returnsQueuedTextOnInterrupt) {
    if (!(await terminal.interrupt(target.address))) throw new Error('Interrupt unconfirmed')
    const current = await terminal.find(agent)
    if (
      current?.address !== target.address ||
      current.threadPrefix !== expected ||
      current.status !== 'idle'
    )
      throw new Error('Draft unavailable')
  }
  await terminal.pressKeys(target.address, sendQueuedNowKey)
  return true
}

export async function stopMessage(
  agent: Target,
  expected: string,
  queuedText: string,
  compacting = false,
  terminal: Terminal = hcTerminal,
): Promise<'changed' | 'unconfirmed' | { unsent: string }> {
  const target = await terminal.find(agent)
  if (target?.status !== 'working' || target.threadPrefix !== expected) return 'changed'
  if (!(await terminal.interrupt(target.address))) return 'unconfirmed'
  if (queuedText) {
    const clearEachLine = queuedText.split('\n').flatMap(() => ['ctrl+u', 'backspace'])
    await terminal.pressKeys(target.address, ...clearEachLine)
    return { unsent: queuedText }
  }
  const { returnedPrompt } = providers[agent.cli]
  if (!returnedPrompt) return { unsent: '' }
  await terminal.sleep(claudePromptRestoreMs)
  if (compacting && agent.cli === 'claude') {
    if (claudeReturnedCompact(await terminal.readScreen(target.address)))
      await terminal.pressKeys(target.address, 'ctrl+c')
    return { unsent: '' }
  }
  const screen = await terminal.readScreen(target.address)
  const unsent = returnedPrompt(screen, await terminal.readMessages(agent, expected)) ?? ''
  if (unsent) await terminal.pressKeys(target.address, 'ctrl+c')
  return { unsent }
}

export async function startAgyConversation(
  agent: Target,
  address: string,
  events: HistoryEvents,
  terminal: Terminal = hcTerminal,
) {
  if (agent.cli !== 'agy' || delivering.has(agent.id)) return
  startingConversations.add(agent.id)
  delivering.add(agent.id)
  try {
    for (let elapsed = 0; elapsed < startupMs; elapsed += switchCheckIntervalMs) {
      const target = await terminal.find(agent)
      if (!target || target.address !== address || target.threadPrefix) return
      if (target.status === 'idle') {
        await switchConversation(
          { text: providers.agy.newConversationCommand, agent, target, terminal },
          events,
        )
        return
      }
      if (target.status || !target.starting) return
      await terminal.sleep(switchCheckIntervalMs)
    }
  } finally {
    startingConversations.delete(agent.id)
    delivering.delete(agent.id)
  }
}

export async function trustFolder(
  agent: Target,
  events: HistoryEvents,
  terminal: Terminal = hcTerminal,
) {
  const target = await terminal.find(agent)
  if (!target || target.threadPrefix) return false
  for (let moves = 0; ; moves++) {
    const screen = await terminal.readScreen(target.address)
    if (!showsTrustPrompt(agent.cli, screen) || moves > maxTrustMoves) return false
    if (selectsTrust(agent.cli, screen)) break
    await terminal.pressKeys(target.address, 'down')
    await terminal.sleep(trustRedrawMs)
  }
  await terminal.pressKeys(target.address, 'enter')
  if (agent.cli !== 'agy') return true
  for (let checks = 0; checks < maxSwitchChecks; checks++) {
    await terminal.sleep(switchCheckIntervalMs)
    const ready = await terminal.find(agent)
    if (ready?.status !== 'idle') continue
    await startAgyConversation(agent, ready.address, events, terminal)
    break
  }
  return true
}

export async function sendMessage(
  text: string,
  events: HistoryEvents,
  expected: string | undefined,
  agent: Target,
  terminal: Terminal = hcTerminal,
  canSendTo: (target: Delivery['target']) => boolean = () => true,
): Promise<SendResult> {
  if (delivering.has(agent.id)) return 'working'
  delivering.add(agent.id)
  try {
    return await deliver(text, events, expected, agent, terminal, canSendTo)
  } finally {
    delivering.delete(agent.id)
  }
}

type Delivery = {
  text: string
  agent: Target
  target: NonNullable<Awaited<ReturnType<typeof findTerminal>>>
  terminal: Terminal
}

async function deliver(
  text: string,
  events: HistoryEvents,
  expected: string | undefined,
  agent: Target,
  terminal: Terminal,
  canSendTo: (target: Delivery['target']) => boolean,
): Promise<SendResult> {
  const { startsConversationFromGui, sendsToUnknownConversation } = providers[agent.cli]
  const target = await terminal.find(agent)
  if (target?.status === 'blocked') return 'blocked'
  const working = target?.status === 'working'
  if (working && isSlashCommand(text)) return 'working'
  if (!working && target?.status !== 'idle' && target?.status !== 'done') return 'unavailable'
  const switching = text === '/clear' || text === '/new' || text.startsWith('/resume ')
  const startsFirstConversation = startsConversationFromGui && switching && !target.threadPrefix
  if (!expected && !sendsToUnknownConversation && !startsFirstConversation) return 'changed'
  if (expected && target.threadPrefix !== expected) return 'changed'
  if (!canSendTo(target)) return 'working'
  const delivery = { text, agent, target, terminal }
  return switching ? switchConversation(delivery, events) : sendText(delivery)
}

async function sendText(delivery: Delivery): Promise<SendResult> {
  const { text, target, terminal } = delivery
  const sentAtMs = Date.now()
  const { reply, close } = terminal.submitText(target.address, text, target.status === 'idle')
  try {
    const result = await reply
    if (result !== 'sent') return result
    if (target.status === 'working') return 'queued'
    const rejected = isSlashCommand(text) && (await rejectedCommand(delivery, sentAtMs))
    return rejected ? 'unknownCommand' : 'sent'
  } finally {
    close()
  }
}

async function rejectedCommand({ text, agent, target, terminal }: Delivery, sentAtMs: number) {
  const command = text.trim().split(/\s/)[0]!
  if (agent.cli === 'claude' && target.threadPrefix) {
    await terminal.sleep(claudeRejectionRecordedMs)
    return claudeRejectedCommand(
      target.threadPrefix,
      agent.cwd,
      command,
      sentAtMs,
      claudeHomeOf(agent),
    )
  }
  if (agent.cli !== 'codex') return false
  const screen = await terminal.readScreen(target.address)
  if (!codexRejectedCommand(screen, command)) return false
  await terminal.pressKeys(target.address, 'ctrl+c')
  return true
}

async function switchConversation(
  { text, agent, target, terminal }: Delivery,
  events: HistoryEvents,
): Promise<SendResult> {
  const { address, threadPrefix } = target
  const codex = agent.cli === 'codex'
  const resumeId = text.startsWith('/resume ') ? text.slice('/resume '.length) : undefined
  if (resumeId && threadPrefix && resumeId.startsWith(threadPrefix)) return 'sent'
  if (codex && resumeId && codexConversationLocked(await terminal.readScreen(address))) {
    const result = await terminal.restart(agent, { address, thread: resumeId })
    return result === 'busy' ? 'changed' : 'sent'
  }
  const { reply, close } = terminal.submitText(address, text, target.status === 'idle')
  try {
    const result = await (codex
      ? Promise.race([codexTitleChanged(events, address, threadPrefix), reply])
      : agent.cli === 'agy' && !threadPrefix && text === providers.agy.newConversationCommand
        ? Promise.race([reply, terminal.sleep(switchCheckIntervalMs)])
        : reply)
    if (result && result !== 'sent') return result
    for (let check = 1; check <= maxSwitchChecks; check++) {
      const next = await terminal.find(agent)
      const switched =
        next?.address === address &&
        next.threadPrefix &&
        (resumeId ? resumeId.startsWith(next.threadPrefix) : next.threadPrefix !== threadPrefix)
      if (switched) return 'sent'
      if (check < maxSwitchChecks) await terminal.sleep(switchCheckIntervalMs)
    }
    return codex && !resumeId ? 'unavailable' : 'changed'
  } finally {
    events.onTitle.delete(address)
    close()
  }
}

function codexTitleChanged(events: HistoryEvents, address: string, threadPrefix?: string) {
  return new Promise<SendResult>((resolve) => {
    events.onTitle.set(address, (title) => {
      const next = threadPrefixFromTitle(title)
      if (next && next !== threadPrefix) resolve('sent')
    })
  })
}

export async function readSendResult(proc: {
  stdout: ReadableStream<Uint8Array<ArrayBuffer>>
}): Promise<SendResult> {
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
      if (reply.error?.data?.hint?.startsWith('nothing was typed')) return 'unavailable'
      throw new Error('hc send failed')
    }
  }
  throw new Error('hc disconnected')
}
