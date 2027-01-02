import {
  delegationWaitMinutes,
  type DelegationReservation,
  type DelegationResult,
  type DelegationTrigger,
} from '../../shared/delegation'
import { githubRepositoryUrl } from '../../shared/remote'
import { runInBackground } from '../background'
import type { ScheduledMessages } from '../conversation/scheduled'
import type { HistoryEvents } from '../conversation/events'
import { messagesIn, readConversation, type Message } from '../conversation/history'
import { isNewOrUpdated, type PullRequest, type PullRequests } from '../conversation/pull-request'
import { findTarget, newAgentId, removeAgent, savedAgents, type Target } from '../projects/agents'
import type { Launch, LaunchDelegation, NewAgentSettings } from '../projects/launch'
import { originUrl } from '../projects/repositories'
import { providers } from '../providers/providers'
import { readSettings, writeSettings } from '../settings'
import type { AgentMessages } from './messages'
import { closeTerminal, findTerminal, isRestarting } from '../terminal/terminal'

type StoredRequest = {
  id: string
  projectId: string
  agent: NewAgentSettings
  delegation: LaunchDelegation
  recipientId?: string
  failure?: string
}

type ImmediateRequest = StoredRequest & { trigger?: undefined }

type StoredReservation = StoredRequest & {
  trigger: DelegationTrigger
  threadPrefix: string
  address: string
  completedTurns: number
  uncountedReplyAtMs?: number
  waitingFor: 'currentTurn' | 'nextTurn' | 'newPullRequest'
  knownPullRequest?: Pick<PullRequest, 'number' | 'headCommit'>
}

type Timer = ReturnType<typeof setTimeout>

type FinishedTurnOutcome = 'sent' | 'notSent' | { undeliveredTo?: string }

const rewatchDelayMs = 5000
const checkIntervalMs = 30_000
const settledMs = 5000

const interruptedLaunch =
  '送信中に hwcx が再起動しました。エージェントの一覧を見て、届いていなければもう一度依頼してください'

const switchedConversation = '会話が切り替わったため、依頼を送りませんでした'

const interruptedReservation = '伝言を送る前に hwcx が再起動したため、伝言と依頼を送りませんでした'

const rejectedSourceMessage = 'この会話に伝言を送れなかったため、依頼を送りませんでした'

const unconfirmedSourceMessage =
  '伝言が届いたか確認できなかったため、依頼を送りませんでした。会話を確認してください'

const launchFailures: Record<Exclude<DelegationResult, 'sent'>, string> = {
  sentWithoutSourceInstruction:
    '依頼は送りましたが、この会話への指示を送れませんでした。回答が届いたら、進め方を伝えてください',
  sourceInstructionUnconfirmed:
    '依頼は送りましたが、この会話への指示が届いたか確認できませんでした。会話を確認してください',
  sourceSwitched: 'エージェントを追加しましたが、会話が切り替わったため、依頼を送りませんでした',
  expired: `エージェントを追加しましたが、フォルダーの信頼確認などが${delegationWaitMinutes}分以内に済まなかったため、依頼を送りませんでした`,
  failed: 'エージェントを追加しましたが、依頼の送信を確認できませんでした',
}

const retryableFailures = [
  interruptedLaunch,
  launchFailures.sourceSwitched,
  launchFailures.expired,
  launchFailures.failed,
]

function withSourceMessage({ prompt, sourceMessage }: LaunchDelegation) {
  if (!sourceMessage) return prompt
  const { sourceInstruction } = prompt
  if (!sourceInstruction) return { ...prompt, sourceInstruction: sourceMessage }
  return {
    ...prompt,
    sourceInstruction: `${sourceInstruction}\n\n## ユーザーからの伝言（ここまでの内容と食い違うときは、こちらを優先）\n\n${sourceMessage}`,
  }
}

const unconfirmedFailures = [unconfirmedSourceMessage, launchFailures.sourceInstructionUnconfirmed]

const sourceMessagePreviewLength = 300

function unsentMessage({ delegation, failure }: StoredRequest) {
  if (failure && unconfirmedFailures.includes(failure)) return ''
  return delegation.sourceMessage ?? ''
}

function isRetryable(request: ImmediateRequest | StoredReservation) {
  if (request.failure) return retryableFailures.includes(request.failure)
  return !!request.trigger && request.waitingFor === 'newPullRequest'
}

function isBusy(status: string | undefined) {
  return status === 'working' || status === 'blocked'
}

function isStopped(status: string | undefined) {
  return status === 'done' || status === 'idle' || status === 'error'
}

function uncountedReplyAtMs(terminal: { onlyBackgroundTasks?: true; repliedAtMs?: number }) {
  return terminal.onlyBackgroundTasks && terminal.repliedAtMs
}

export class DelegationReservations {
  private path: string
  private requests: Map<string, ImmediateRequest | StoredReservation>
  private launching = new Set<StoredRequest>()
  private confirming = new Set<StoredRequest>()
  private launchedRecipientIds = new Map<StoredRequest, string>()
  private settling = new Map<StoredRequest, Timer>()
  private reportOutcome = new Map<StoredRequest, (outcome: FinishedTurnOutcome) => void>()
  private stopWatching?: () => void
  private rewatchTimer?: Timer
  private checkTimer?: Timer

  constructor(
    private dir: string,
    private events: Pick<HistoryEvents, 'watchInBackground' | 'changed'>,
    private launch: Launch,
    private messages: Pick<AgentMessages, 'delegate' | 'sendWhenStopped'>,
    private pullRequests: Pick<PullRequests, 'find'>,
    private scheduled: Pick<ScheduledMessages, 'view'>,
    private closing: Set<string>,
    private close = closeTerminal,
    private find: (agent: Target) => ReturnType<typeof findTerminal> = findTerminal,
    private getHistory: typeof readConversation = readConversation,
    private settleMs = settledMs,
    private intervalMs = checkIntervalMs,
  ) {
    this.path = dir + '/delegation-reservations.json'
    const stored = readSettings<(ImmediateRequest | StoredReservation)[]>(this.path, [])
    this.requests = new Map(
      stored.map((item) => {
        const id = item.id ?? crypto.randomUUID()
        return [id, { ...item, id }]
      }),
    )
  }

  waitingTriggers() {
    const triggers = new Map<string, DelegationTrigger>()
    for (const { recipientId, trigger } of this.pending())
      if (recipientId) triggers.set(recipientId, trigger)
    return triggers
  }

  delegatingAgentIds() {
    const unfinished = [...this.pending(), ...this.launching, ...this.confirming]
    return new Set(
      unfinished.flatMap((request) => {
        const { sourceAgentId } = request.delegation
        const recipientId = request.recipientId ?? this.launchedRecipientIds.get(request)
        return recipientId ? [sourceAgentId, recipientId] : [sourceAgentId]
      }),
    )
  }

  outcomeOfFinishedTurn(sourceAgentId: string) {
    const reservation = this.requestsFrom(sourceAgentId).find(
      (request) => request.trigger && (this.launching.has(request) || this.isPending(request)),
    )
    if (!reservation?.trigger) return
    const { promise, resolve } = Promise.withResolvers<FinishedTurnOutcome>()
    this.reportOutcome.set(reservation, resolve)
    if (this.isPending(reservation)) void this.checkSafely(reservation)
    return promise
  }

  view(sourceAgentId: string): DelegationReservation[] {
    return this.requestsFrom(sourceAgentId).map((request) => {
      const { id, agent, delegation, trigger, failure } = request
      const shown = {
        id,
        recipientId: request.recipientId,
        promptName: delegation.prompt.name,
        icon: delegation.prompt.icon,
        agentName: agent.name,
        provider: agent.provider,
        model: agent.model,
        effort: agent.effort,
        sourceMessagePreview:
          [...unsentMessage(request)].slice(0, sourceMessagePreviewLength).join('') || undefined,
        trigger,
      }
      if (this.launching.has(request)) return { ...shown, state: 'sending' }
      if (this.confirming.has(request)) return { ...shown, state: 'confirming' }
      return {
        ...shown,
        ...(request.trigger ? { state: request.waitingFor } : {}),
        ...(failure ? { failure } : {}),
        retryable: isRetryable(request),
      }
    })
  }

  request(sourceAgentId: string, id?: string) {
    const request = this.requestsFrom(sourceAgentId).find((item) => item.id === id)
    if (!request) return
    const { prompt, message, sourceMessage = '' } = request.delegation
    const { text, sourceInstruction } = prompt
    return { text, message, sourceInstruction, sourceMessage }
  }

  sendNow(projectId: string, agent: NewAgentSettings, delegation: LaunchDelegation) {
    if (this.sourceClosed(delegation.sourceAgentId)) return 'sourceClosed'
    const id = crypto.randomUUID()
    const request = { id, projectId, agent, delegation, failure: interruptedLaunch }
    this.launching.add(request)
    this.add(request)
    runInBackground('delegation ' + delegation.sourceAgentId, this.finishLaunching(request))
    return 'accepted'
  }

  async reserve(
    projectId: string,
    agent: NewAgentSettings,
    delegation: LaunchDelegation,
    trigger: DelegationTrigger,
  ) {
    const { sourceAgentId } = delegation
    if (this.isActive(sourceAgentId)) return 'exists'
    const source = findTarget(this.dir, sourceAgentId)
    const terminal = await (source && this.find(source))
    if (!source || !terminal?.threadPrefix) return 'noConversation'
    let latest = terminal
    let knownPullRequest
    if (trigger === 'pullRequest') {
      if (!githubRepositoryUrl(originUrl(source.cwd) ?? '')) return 'notGitHub'
      const existing = await this.pullRequests.find(
        source.cwd,
        async () => messagesIn(await this.getHistory(source)),
        true,
      )
      if (existing) knownPullRequest = { number: existing.number, headCommit: existing.headCommit }
      const current = await this.find(source)
      if (
        current?.address !== terminal.address ||
        current.threadPrefix !== terminal.threadPrefix ||
        current.completedTurns !== terminal.completedTurns ||
        (current.onlyBackgroundTasks && current.repliedAtMs !== uncountedReplyAtMs(terminal))
      )
        return 'changed'
      latest = current
    }
    if (this.sourceClosed(sourceAgentId)) return 'sourceClosed'
    if (this.isActive(sourceAgentId)) return 'exists'
    const failedReservations = this.requestsFrom(sourceAgentId).filter(
      (request) =>
        request.trigger && !this.confirming.has(request) && !request.delegation.sourceMessage,
    )
    const sendsMessageFirst = !!delegation.sourceMessage && !isBusy(latest.status)
    const recipientId = newAgentId(this.dir)
    const reservation: StoredReservation = {
      recipientId,
      id: crypto.randomUUID(),
      projectId,
      agent,
      delegation,
      trigger,
      threadPrefix: terminal.threadPrefix,
      address: terminal.address,
      completedTurns: latest.completedTurns ?? 0,
      uncountedReplyAtMs: uncountedReplyAtMs(latest),
      waitingFor: isBusy(latest.status) ? 'currentTurn' : 'nextTurn',
      knownPullRequest,
      failure: sendsMessageFirst ? interruptedReservation : undefined,
    }
    if (sendsMessageFirst) this.launching.add(reservation)
    this.add(reservation, failedReservations)
    try {
      await this.launch(projectId, agent, recipientId)
    } catch (error) {
      this.launching.delete(reservation)
      this.remove(reservation)
      throw error
    }
    if (sendsMessageFirst)
      runInBackground(
        'source message ' + sourceAgentId,
        this.sendSourceMessage(reservation, source),
      )
    this.events.changed()
    return 'reserved'
  }

  unsentSourceMessage(sourceAgentId: string, id?: string) {
    const request = this.requestsFrom(sourceAgentId).find((item) => item.id === id)
    if (!request || this.confirming.has(request)) return ''
    return unsentMessage(request)
  }

  cancel(sourceAgentId: string, id?: string) {
    const request = this.requestsFrom(sourceAgentId).find((item) => item.id === id)
    if (!request) return 'missing'
    if (this.launching.has(request)) return 'sending'
    this.remove(request)
    return 'cancelled'
  }

  retry(sourceAgentId: string, id: string | undefined, sourceSession: string) {
    const request = this.requestsFrom(sourceAgentId).find((item) => item.id === id)
    if (!request) return 'missing'
    if (this.launching.has(request) || this.confirming.has(request)) return 'sending'
    if (!isRetryable(request) || this.recipientClosed(request)) return 'notRetryable'
    if (this.sourceClosed(sourceAgentId)) return 'sourceClosed'
    const { delegation } = request
    if (!request.failure && delegation.sourceSession !== sourceSession) {
      this.fail(request, switchedConversation)
      return 'sourceSwitched'
    }
    request.delegation = { ...delegation, sourceSession }
    this.startLaunching(request, () => (request.delegation = delegation))
    clearTimeout(this.settling.get(request))
    this.settling.delete(request)
    runInBackground('delegation ' + sourceAgentId, this.finishLaunching(request))
    return 'accepted'
  }

  watchWhilePending() {
    const pending = this.pending().length > 0
    if (pending) {
      this.checkTimer ??= setInterval(() => void this.checkPending(), this.intervalMs)
      if (!this.stopWatching && !this.rewatchTimer) this.watch()
      return
    }
    clearInterval(this.checkTimer)
    this.checkTimer = undefined
    clearTimeout(this.rewatchTimer)
    this.rewatchTimer = undefined
    this.stopWatching?.()
    this.stopWatching = undefined
  }

  private requestsFrom(sourceAgentId: string) {
    return [...this.requests.values()].filter(
      ({ delegation }) => delegation.sourceAgentId === sourceAgentId,
    )
  }

  private sourceClosed(sourceAgentId: string) {
    return (
      this.closing.has(sourceAgentId) ||
      !savedAgents(this.dir).some(({ id }) => id === sourceAgentId)
    )
  }

  private isActive(sourceAgentId: string) {
    return this.requestsFrom(sourceAgentId).some(
      (request) => request.trigger && (!request.failure || this.launching.has(request)),
    )
  }

  private isPending(reservation: StoredReservation) {
    return this.requests.get(reservation.id) === reservation && !reservation.failure
  }

  private pending() {
    return [...this.requests.values()].filter(
      (item): item is StoredReservation => !!item.trigger && this.isPending(item),
    )
  }

  private watch() {
    this.stopWatching = this.events.watchInBackground(
      () => this.checkPending(),
      () => {
        this.stopWatching = undefined
        this.rewatchTimer = setTimeout(() => {
          this.rewatchTimer = undefined
          this.watchWhilePending()
        }, rewatchDelayMs)
      },
    )
  }

  private async checkPending() {
    await Promise.all(this.pending().map((item) => this.checkSafely(item)))
  }

  private async checkSafely(reservation: StoredReservation) {
    try {
      await this.check(reservation)
    } catch (error) {
      console.error('delegation reservation', reservation.delegation.sourceAgentId, error)
    }
  }

  private async check(reservation: StoredReservation) {
    const { sourceAgentId } = reservation.delegation
    const source = findTarget(this.dir, sourceAgentId)
    if (!source) {
      if (!savedAgents(this.dir).some(({ id }) => id === sourceAgentId)) this.remove(reservation)
      return
    }
    if (source.paused) return
    const outcomeRequested = this.reportOutcome.has(reservation)
    const terminal = await this.find(source)
    if (!this.isPending(reservation)) return
    if (this.recipientClosed(reservation)) return
    const restarted = terminal?.address !== reservation.address
    if (restarted && reservation.waitingFor === 'currentTurn')
      return this.fail(reservation, '作業中に端末が終了したため、依頼を送りませんでした')
    if (!terminal?.threadPrefix) return
    if (terminal.threadPrefix !== reservation.threadPrefix)
      return this.fail(reservation, switchedConversation)
    if (restarted) {
      reservation.address = terminal.address
      reservation.completedTurns = 0
      reservation.uncountedReplyAtMs = undefined
      this.save()
    }
    const completedTurns = terminal.completedTurns ?? 0
    const { repliedAtMs } = terminal
    const awaitsNewReply =
      reservation.waitingFor !== 'currentTurn' && repliedAtMs === reservation.uncountedReplyAtMs
    const countsKnownReply =
      isStopped(terminal.status) &&
      awaitsNewReply &&
      repliedAtMs !== undefined &&
      completedTurns > reservation.completedTurns
    if (countsKnownReply) {
      reservation.completedTurns = completedTurns
      reservation.uncountedReplyAtMs = undefined
      this.save()
    }
    const finishedTurn =
      completedTurns > reservation.completedTurns ||
      (terminal.onlyBackgroundTasks && !awaitsNewReply)
    if (!isStopped(terminal.status) || !finishedTurn) {
      clearTimeout(this.settling.get(reservation))
      this.settling.delete(reservation)
      if (isBusy(terminal.status) && reservation.waitingFor !== 'currentTurn') {
        reservation.waitingFor = 'currentTurn'
        this.save()
      }
      const alreadyCounted =
        isStopped(terminal.status) &&
        terminal.completedTurns !== undefined &&
        reservation.waitingFor !== 'currentTurn'
      if (outcomeRequested && alreadyCounted) this.report(reservation, 'notSent')
      return
    }
    if (this.settling.has(reservation)) return
    const timer: Timer = setTimeout(
      () =>
        runInBackground(
          'delegation reservation ' + source.id,
          this.finishTurn(reservation, source, completedTurns, repliedAtMs, timer),
        ),
      this.settleMs,
    )
    this.settling.set(reservation, timer)
  }

  private async finishTurn(
    reservation: StoredReservation,
    source: Target,
    completedTurns: number,
    repliedAtMs: number | undefined,
    timer: Timer,
  ) {
    try {
      const outcome = await this.turnOutcome(reservation, source)
      const terminal = await this.find(source)
      if (this.settling.get(reservation) !== timer) return
      this.settling.delete(reservation)
      const unchanged =
        terminal?.address === reservation.address &&
        terminal.threadPrefix === reservation.threadPrefix &&
        terminal.completedTurns === completedTurns &&
        terminal.repliedAtMs === repliedAtMs &&
        isStopped(terminal.status)
      if (!unchanged) return await this.checkSafely(reservation)
      if (outcome === 'stopped' || terminal.status === 'error')
        return this.fail(reservation, '作業が中断かエラーで終わったため、依頼を送りませんでした')
      if (outcome === 'working') return await this.checkSafely(reservation)
      if (outcome === 'ready') return await this.send(reservation)
      reservation.completedTurns = completedTurns
      reservation.uncountedReplyAtMs = uncountedReplyAtMs(terminal)
      reservation.waitingFor = outcome
      this.report(reservation, 'notSent')
      this.save()
    } catch (error) {
      console.error('delegation reservation', source.id, error)
      if (this.settling.get(reservation) === timer)
        this.fail(reservation, '作業の結果を確認できなかったため、依頼を送りませんでした')
    }
  }

  private async turnOutcome(
    { threadPrefix, trigger, knownPullRequest }: StoredReservation,
    source: Target,
  ) {
    const history = await this.getHistory(source)
    if (!history) throw new Error('History unavailable')
    if (typeof history !== 'object' || history.threadPrefix !== threadPrefix) return 'working'
    if (history.working || history.blocked) return 'working'
    const messages: Message[] = history.messages
    await providers[source.cli].stopLog?.apply(this.dir, threadPrefix, messages)
    const last = messages.at(-1)
    if (last?.turnEndStatus === 'interrupted' || last?.turnEndStatus === 'failed') return 'stopped'
    if (last?.role !== 'assistant') return 'nextTurn'
    if (trigger === 'completed') return 'ready'
    const current = await this.pullRequests.find(source.cwd, async () => messages, true)
    return isNewOrUpdated(current, knownPullRequest) ? 'ready' : 'newPullRequest'
  }

  private async sendSourceMessage(reservation: StoredReservation, source: Target) {
    const { delegation, threadPrefix } = reservation
    const { sourceMessage = '', sourceSession = threadPrefix } = delegation
    const text = sourceMessage.startsWith('/') ? ' ' + sourceMessage : sourceMessage
    try {
      if (this.recipientClosed(reservation)) return
      reservation.failure = unconfirmedSourceMessage
      this.saveOrRevert(() => (reservation.failure = rejectedSourceMessage))
      const result = await this.messages.sendWhenStopped(source, sourceSession, text)
      if (result === 'switched' || result === 'rejected') {
        reservation.failure = result === 'switched' ? switchedConversation : rejectedSourceMessage
        return
      }
      const { state, terminal } = result
      if (state === 'sent') reservation.delegation = { ...delegation, sourceMessage: '' }
      reservation.failure = undefined
      reservation.address = terminal.address
      reservation.completedTurns = terminal.completedTurns ?? 0
      reservation.uncountedReplyAtMs = uncountedReplyAtMs(terminal)
      reservation.waitingFor = state === 'busy' ? 'currentTurn' : 'nextTurn'
    } finally {
      this.launching.delete(reservation)
      if (reservation.failure) this.report(reservation, { undeliveredTo: reservation.recipientId })
      this.events.changed()
      this.save()
    }
  }

  private async send(reservation: StoredReservation) {
    this.startLaunching(reservation)
    await this.finishLaunching(reservation)
  }

  private startLaunching(request: StoredRequest, revert = () => {}) {
    const { failure } = request
    this.launching.add(request)
    request.failure = interruptedLaunch
    this.saveOrRevert(() => {
      this.launching.delete(request)
      request.failure = failure
      revert()
    })
  }

  private async finishLaunching(request: StoredRequest) {
    let delegated: DelegationResult = 'failed'
    const onConfirming = () => {
      this.launching.delete(request)
      this.confirming.add(request)
      this.report(request, { undeliveredTo: request.recipientId })
      this.events.changed()
    }
    const onInstructing = () => {
      request.failure = launchFailures.sourceInstructionUnconfirmed
      this.save()
    }
    try {
      const { projectId, agent, delegation } = request
      let recipientId = request.recipientId
      if (!recipientId) {
        recipientId = newAgentId(this.dir)
        this.launchedRecipientIds.set(request, recipientId)
        const launched = await this.launch(projectId, agent, recipientId)
        if (!launched.started) return
      }
      delegated = await this.messages.delegate(
        delegation.sourceAgentId,
        recipientId,
        withSourceMessage(delegation),
        delegation.message,
        { sourceSession: delegation.sourceSession, onConfirming, onInstructing },
      )
    } finally {
      this.launching.delete(request)
      this.confirming.delete(request)
      this.launchedRecipientIds.delete(request)
      const reachedRecipient =
        delegated === 'sent' ||
        delegated === 'sentWithoutSourceInstruction' ||
        delegated === 'sourceInstructionUnconfirmed'
      this.report(request, reachedRecipient ? 'sent' : { undeliveredTo: request.recipientId })
      if (delegated === 'sent') this.requests.delete(request.id)
      else request.failure = launchFailures[delegated]
      this.save()
    }
  }

  private report(request: StoredRequest, outcome: FinishedTurnOutcome) {
    this.reportOutcome.get(request)?.(outcome)
    this.reportOutcome.delete(request)
  }

  private recipientClosed(request: StoredRequest) {
    if (!request.recipientId || savedAgents(this.dir).some(({ id }) => id === request.recipientId))
      return false
    this.fail(request, '依頼先のエージェントが閉じられたため、依頼を送りませんでした')
    return true
  }

  private fail(reservation: StoredRequest, failure: string) {
    const previous = reservation.failure
    clearTimeout(this.settling.get(reservation))
    this.settling.delete(reservation)
    reservation.failure = failure
    this.saveOrRevert(() => (reservation.failure = previous))
    this.report(reservation, { undeliveredTo: reservation.recipientId })
  }

  private add(request: ImmediateRequest | StoredReservation, replaced: StoredRequest[] = []) {
    const previous = new Map(this.requests)
    for (const { id } of replaced) this.requests.delete(id)
    this.requests.set(request.id, request)
    this.saveOrRevert(() => {
      this.requests = previous
      this.launching.delete(request)
    })
  }

  private remove(request: StoredRequest) {
    clearTimeout(this.settling.get(request))
    this.settling.delete(request)
    const previous = new Map(this.requests)
    this.requests.delete(request.id)
    this.saveOrRevert(() => (this.requests = previous))
    this.report(request, 'notSent')
    if (request.recipientId && !request.failure)
      runInBackground('cancel delegation', this.closeUnused(request.recipientId))
  }

  private async closeUnused(id: string) {
    if (this.closing.has(id) || isRestarting(id)) return
    this.closing.add(id)
    try {
      const target = findTarget(this.dir, id)
      if (!target) return
      const terminal = await this.find(target)
      if (
        !terminal ||
        terminal.completedTurns ||
        isBusy(terminal.status) ||
        terminal.status === 'done'
      )
        return
      if (this.requestsFrom(id).length || this.scheduled.view(id)) return
      if (terminal.threadPrefix) {
        const history = await this.getHistory(target)
        if (
          !history ||
          typeof history !== 'object' ||
          history.threadPrefix !== terminal.threadPrefix ||
          history.working ||
          history.blocked ||
          history.messages.length
        )
          return
      }
      const result = await this.close(target, '', terminal.address)
      if (result.warning) return
      removeAgent(this.dir, id)
      this.events.changed()
    } finally {
      this.closing.delete(id)
    }
  }

  private saveOrRevert(revert: () => void) {
    try {
      this.save()
    } catch (error) {
      revert()
      throw error
    }
  }

  private save() {
    writeSettings(this.path, [...this.requests.values()])
    this.watchWhilePending()
    this.events.changed()
  }
}
