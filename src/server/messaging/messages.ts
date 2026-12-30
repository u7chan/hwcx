import { Exchanges } from './exchanges'
import { messagingDir } from './config'
import { MessageQueues } from '../conversation/queue'
import { providers } from '../providers/providers'
import { readSettings, writeSettings } from '../settings'
import { resumableCodexThread } from '../providers/codex'
import type { Target } from '../projects/agents'
import { publicAgentId, type SendApproval } from '../../shared/messaging'
import { agentDirectory, findTarget } from '../projects/agents'
import type { HistoryEvents } from '../conversation/events'
import { readAgentSession } from '../projects/sessions'
import { findTerminal, isStartingTerminal } from '../terminal/terminal'
import { readScreen, sendMessage, startAgyConversation } from '../terminal/messages'
import { folderAwaitingTrust } from '../terminal/trust'
import {
  delegationWaitMinutes,
  type DelegationPrompt,
  type DelegationResult,
} from '../../shared/delegation'

const delegationTimings = {
  startupMs: 30_000,
  retryMs: 500,
  waitMs: delegationWaitMinutes * 60_000,
  checkMs: 2_000,
}
const retryableResults = ['unavailable', 'working', 'changed']

function delegationText({ name, text }: DelegationPrompt, message: string) {
  const request = `${text}

## 回答の送り方

この依頼は、ユーザーが hwcx の画面から送ったもので、依頼元のエージェントは依頼したことを知りません。作業が終わったら、必ず hwcx の respond ツールで回答を送ってください。通常の返答だけでは依頼元に届きません。回答の冒頭に、ユーザーが hwcx の画面から送った「${name}」への回答であることと、依頼の要約を書いてください。`
  if (!message) return request
  return `${request}\n\n## ユーザーからの追加メッセージ（ここまでの内容と食い違うときは、こちらを優先）\n\n${message}`
}

export function destinations(dir: string) {
  return agentDirectory(dir)
    .filter(({ isolation, paused }) => !isolation && !paused)
    .map(({ id, name, provider, project, projectId }) => ({
      id,
      name,
      provider,
      project,
      projectId,
    }))
}

export class AgentMessages {
  readonly exchanges: Exchanges
  private responding = new Set<string>()
  readonly queues = new MessageQueues()
  private approving = new Set<string>()
  private pending = new Map<string, { request: SendApproval; finish: (allow: boolean) => void }>()
  constructor(
    private dir: string,
    private events: HistoryEvents,
    private find = findTerminal,
    private send = sendMessage,
    private resolveCodex = resumableCodexThread,
    private startConversation = startAgyConversation,
    private read = readScreen,
  ) {
    this.exchanges = new Exchanges(dir)
  }

  current() {
    return this.pending.values().next().value?.request ?? null
  }

  decide(id: string, allow: boolean) {
    const item = this.pending.get(id)
    if (!item) return false
    item.finish(allow)
    return true
  }

  private async fullSessionId<Prefix extends string | null | undefined>(
    { cli, cwd }: Target,
    threadPrefix: Prefix,
  ) {
    return threadPrefix && cli === 'codex' && threadPrefix.length < 36
      ? await this.resolveCodex(threadPrefix, cwd)
      : threadPrefix
  }

  private async sessionId(agent: Target) {
    return this.fullSessionId(agent, (await this.find(agent))?.threadPrefix)
  }

  private confirm(request: SendApproval, signal: AbortSignal) {
    return new Promise<boolean>((resolve) => {
      const cancel = () => finish(false)
      const finish = (allow: boolean) => {
        clearTimeout(timer)
        signal.removeEventListener('abort', cancel)
        this.pending.delete(request.id)
        this.events.changed()
        resolve(allow)
      }
      const timer = setTimeout(cancel, 50000)
      this.pending.set(request.id, { request, finish })
      signal.addEventListener('abort', cancel, { once: true })
      this.events.changed()
      if (signal.aborted) cancel()
    })
  }

  async currentSession(agentId: string) {
    const agent = findTarget(this.dir, agentId)
    return (agent && (await this.sessionId(agent))) || undefined
  }

  async recordedSession(agent: Target) {
    if (isStartingTerminal(agent.id)) return
    const terminal = await this.find(agent)
    return terminal ? terminal.threadPrefix : readAgentSession(this.dir, agent.id)
  }

  private async instructSource(
    source: Target,
    session: string,
    recipient: string,
    prompt: DelegationPrompt,
    { startupMs, retryMs }: Pick<typeof delegationTimings, 'startupMs' | 'retryMs'>,
  ) {
    const name = destinations(this.dir).find(({ id }) => id === recipient)?.name
    const text = `「${name}」（${publicAgentId(recipient)}）に「${prompt.name}」を送りました。回答はこの会話に届きます。\n\n${prompt.sourceInstruction}`
    const deadlineMs = Date.now() + startupMs
    for (;;) {
      const terminal = await this.find(source)
      if ((await this.fullSessionId(source, terminal?.threadPrefix)) !== session) return false
      const sentAtMs = Date.now()
      const result = await this.send(text, this.events, terminal?.threadPrefix, source)
      if (result === 'queued') this.queues.add(source.id, text, sentAtMs)
      if (result === 'sent' || result === 'queued') {
        this.events.changed()
        return true
      }
      if (!retryableResults.includes(result) || Date.now() >= deadlineMs) return false
      await Bun.sleep(retryMs)
    }
  }

  async sendWhenStopped(
    source: Target,
    session: string,
    text: string,
    {
      startupMs,
      retryMs,
    }: Pick<typeof delegationTimings, 'startupMs' | 'retryMs'> = delegationTimings,
  ) {
    const deadlineMs = Date.now() + startupMs
    for (;;) {
      const terminal = await this.find(source)
      if (!terminal || (await this.fullSessionId(source, terminal.threadPrefix)) !== session)
        return 'switched' as const
      if (terminal.status === 'working' || terminal.status === 'blocked')
        return { state: 'busy' as const, terminal }
      let beforeSending = terminal
      const result = await this.send(
        text,
        this.events,
        terminal.threadPrefix,
        source,
        undefined,
        (target) => {
          beforeSending = target
          return target.status !== 'working'
        },
      )
      if (result === 'sent') {
        this.events.changed()
        return { state: 'sent' as const, terminal: beforeSending }
      }
      const retryable = result === 'blocked' || retryableResults.includes(result)
      if (!retryable || Date.now() >= deadlineMs) return 'rejected' as const
      await Bun.sleep(retryMs)
    }
  }

  async delegate(
    sender: string,
    recipient: string,
    prompt: DelegationPrompt,
    message = '',
    {
      sourceSession,
      onConfirming,
      onInstructing,
    }: { sourceSession?: string; onConfirming?: () => void; onInstructing?: () => void } = {},
    { startupMs, retryMs, waitMs, checkMs } = delegationTimings,
  ): Promise<DelegationResult> {
    const source = findTarget(this.dir, sender)
    const session = source && (await this.sessionId(source))
    if (!session) return 'failed'
    if (sourceSession && session !== sourceSession) return 'sourceSwitched'
    const deliverOnceStarted = async (): Promise<DelegationResult | 'confirming'> => {
      const deadlineMs = Date.now() + startupMs
      const { signal } = new AbortController()
      for (;;) {
        const current = await this.sessionId(source)
        if (current && current !== session) return 'sourceSwitched'
        const result = await this.deliver(
          sender,
          recipient,
          delegationText(prompt, message),
          signal,
          {
            kind: 'request',
            id: crypto.randomUUID(),
            sourceSession: session,
          },
        )
        if (result === 'sent' || result === 'queued') {
          if (!prompt.sourceInstruction) return 'sent'
          try {
            onInstructing?.()
          } catch (error) {
            console.error('source instruction', sender, error)
            return 'sentWithoutSourceInstruction'
          }
          try {
            const instructed = await this.instructSource(source, session, recipient, prompt, {
              startupMs,
              retryMs,
            })
            return instructed ? 'sent' : 'sentWithoutSourceInstruction'
          } catch {
            return 'sourceInstructionUnconfirmed'
          }
        }
        if (result === 'blocked') return 'confirming'
        if (!retryableResults.includes(result)) return 'failed'
        if (Date.now() >= deadlineMs) return 'confirming'
        await Bun.sleep(retryMs)
      }
    }
    const deliverAfterConfirmation = async (): Promise<DelegationResult> => {
      const deadlineMs = Date.now() + waitMs
      while (Date.now() < deadlineMs) {
        await Bun.sleep(checkMs)
        const target = findTarget(this.dir, recipient)
        if (!target) return 'failed'
        const terminal = await this.find(target).catch(() => undefined)
        if (!terminal?.status || terminal.status === 'blocked') continue
        if (!terminal.threadPrefix)
          await this.startConversation(target, terminal.address, this.events)
        const result = await deliverOnceStarted()
        if (result !== 'confirming') return result
      }
      return 'expired'
    }
    const result = await deliverOnceStarted()
    if (result !== 'confirming') return result
    onConfirming?.()
    return deliverAfterConfirmation()
  }

  async respond(sender: string, requestId: string, text: string, signal: AbortSignal) {
    const request = this.exchanges.request(requestId)
    if (!request || request.recipient !== sender) return 'unknown_request'
    if (this.responding.has(requestId) || this.exchanges.answered(requestId))
      return 'already_answered'
    this.responding.add(requestId)
    try {
      return await this.deliver(sender, request.sender, text, signal, {
        kind: 'response',
        id: requestId,
        sourceSession: request.targetSession,
        targetSession: request.session,
      })
    } finally {
      this.responding.delete(requestId)
    }
  }

  private matchingDestinations(destination: string) {
    const shortId = /^(?:hwcx_)?([a-f0-9]{6})$/.exec(destination)?.[1]
    return destinations(this.dir).filter(
      (a) => a.id === destination || (shortId && a.id.startsWith(shortId)),
    )
  }

  async folderAwaitingTrust(sender: string, destination: string) {
    const source = findTarget(this.dir, sender)
    if (!source || source.paused || !(await this.sessionId(source))) return
    const [match, ...others] = this.matchingDestinations(destination)
    const target = match && !others.length && findTarget(this.dir, match.id)
    if (!target) return
    const terminal = await this.find(target)
    if (!terminal || terminal.threadPrefix) return
    const screen = await this.read(terminal.address).catch(() => '')
    return folderAwaitingTrust(target, screen)
  }

  async deliver(
    sender: string,
    destination: string,
    text: string,
    signal: AbortSignal,
    protocol:
      | { kind: 'request' | 'notify'; id: string; sourceSession?: string }
      | { kind: 'response'; id: string; sourceSession: string | null; targetSession: string } = {
      kind: 'notify',
      id: crypto.randomUUID(),
    },
  ) {
    if (
      typeof destination !== 'string' ||
      typeof text !== 'string' ||
      !text.trim() ||
      text.length > 16000 ||
      /[\p{Cc}]/u.test(text.replaceAll(/[\r\n\t]/g, ''))
    )
      return 'invalid'
    const from = destinations(this.dir).find((a) => a.id === sender)
    const matches = this.matchingDestinations(destination)
    if (matches.length > 1) return 'ambiguous'
    const to = matches[0]
    if (!from || !to) return 'unavailable'
    const id = to.id
    if (id === sender) return 'invalid'
    const source = findTarget(this.dir, sender)
    const target = findTarget(this.dir, id)
    if (!source || !target || source.paused || target.paused) return 'unavailable'
    const session = await this.sessionId(source)
    const recipient = await this.find(target)
    if (!session || !recipient) return 'unavailable'
    if (recipient.status === 'blocked') return 'blocked'
    if (
      !['idle', 'done', 'working'].includes(recipient.status ?? '') ||
      (!recipient.threadPrefix && !providers[target.cli].sendsToUnknownConversation)
    )
      return 'unavailable'
    const targetSession = await this.fullSessionId(target, recipient.threadPrefix)
    if (protocol.sourceSession && session !== protocol.sourceSession) return 'changed'
    if (protocol.kind === 'response') {
      if (targetSession !== protocol.targetSession) return 'changed'
      if (!protocol.sourceSession) {
        const history = await providers[source.cli].readHistory(session, source, true)
        if (
          !history?.messages.some(
            (m) =>
              m.role === 'user' &&
              m.text.startsWith(
                '[hwcx agent ' + publicAgentId(id) + ' request ' + protocol.id + ']',
              ),
          )
        )
          return 'changed'
      }
    }
    const key = JSON.stringify([sender, session, to.projectId])
    const path = messagingDir(this.dir, sender, source.cli) + '/approvals.json'
    const needsApproval =
      from.projectId !== to.projectId && !readSettings<string[]>(path, []).includes(key)
    if (this.approving.has(key)) return 'approval_pending'
    if (needsApproval) this.approving.add(key)
    try {
      if (needsApproval) {
        const approved = await this.confirm(
          {
            id: crypto.randomUUID(),
            from: from.project + ' / ' + from.name,
            to: to.project + ' / ' + to.name,
            project: to.project,
            text,
          },
          signal,
        )
        if (!approved) return 'denied'
      }
      if (
        (await this.sessionId(source)) !== session ||
        !findTarget(this.dir, id) ||
        !findTarget(this.dir, sender)
      )
        return 'changed'
      if (signal.aborted) return 'cancelled'
      const message =
        '[hwcx agent ' +
        publicAgentId(sender) +
        ' ' +
        protocol.kind +
        ' ' +
        protocol.id +
        ']\n' +
        text
      this.exchanges.reserve({
        kind: protocol.kind,
        id: protocol.id,
        sender,
        session,
        recipient: id,
        targetSession: targetSession ?? null,
        text,
      })
      const sentAtMs = Date.now()
      let result
      try {
        result = await this.send(message, this.events, recipient.threadPrefix, target)
      } finally {
        const success = result === 'sent' || result === 'queued'
        this.exchanges.complete(protocol.id, protocol.kind, success ? sentAtMs : null)
      }
      if (result !== 'sent' && result !== 'queued') return result
      if (result === 'queued') this.queues.add(id, message, sentAtMs)
      this.events.changed()
      if (needsApproval) {
        try {
          writeSettings(path, [...readSettings<string[]>(path, []), key])
        } catch {
          console.error('Failed to persist messaging approval')
        }
      }
      return result
    } finally {
      if (needsApproval) this.approving.delete(key)
    }
  }
}
