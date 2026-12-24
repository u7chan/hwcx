import { sendNotification, WebPushError } from 'web-push'
import {
  viewingReportIntervalMs,
  type NotificationKind,
  type PushMessage,
  type PushRegistration,
  type PushTarget,
} from '../../shared/notifications'
import {
  agentHash,
  providerLabels,
  type AgentStatus,
  type AgentStatuses,
} from '../../shared/project'
import type { Session } from '../auth/auth'
import { runInBackground } from '../background'
import type { HistoryEvents } from '../conversation/events'
import { messagesIn, readConversation } from '../conversation/history'
import { isNewOrUpdated, type PullRequest, type PullRequests } from '../conversation/pull-request'
import type { DelegationReservations } from '../messaging/delegation-reservations'
import type { Exchanges } from '../messaging/exchanges'
import { findTarget, projectList, savedAgents } from '../projects/agents'
import { agentStatuses } from '../terminal/terminal'
import {
  activeSubscriptions,
  pushKeys,
  removeSubscription,
  saveSubscription,
  type DeviceSubscription,
} from './subscriptions'

const rewatchDelayMs = 5000
const viewingExpiryMs = viewingReportIntervalMs * 1.5
const sendTimeoutMs = 10_000
const lastReplyRecordedMs = 500
const undeliveredExpirySeconds = 24 * 60 * 60
const contactRequiredByPushServices = 'https://example.com'

function sendPush(dir: string, { endpoint, keys }: PushTarget, message: PushMessage) {
  return sendNotification({ endpoint, keys }, JSON.stringify(message), {
    vapidDetails: { subject: contactRequiredByPushServices, ...pushKeys(dir) },
    TTL: undeliveredExpirySeconds,
    urgency: 'high',
    timeout: sendTimeoutMs,
  })
}

type State = AgentStatus['state']

type Announcement = { kinds: NotificationKind[]; text: string }

const waiting: Announcement = { kinds: ['attention'], text: '入力待ちです' }
const failed: Announcement = { kinds: ['attention'], text: 'エラーで止まりました' }
const completed: Announcement = { kinds: ['completed'], text: '完了しました' }
const completedWithoutResponse: Announcement = {
  kinds: ['attention'],
  text: '依頼に回答せずに完了しました',
}
const completedWithUndeliveredRequest: Announcement = {
  kinds: ['attention', 'pullRequest', 'completed'],
  text: '完了しましたが、予約した依頼を送れていません',
}
const completedWithUnknownPullRequest: Announcement = {
  kinds: ['pullRequest', 'completed'],
  text: '完了しました',
}

type Turn = {
  previousEndMs: number
  pullRequestsBefore: Promise<PullRequest[] | undefined>
}

function announcementFor(previous: State, current: State) {
  if (current === previous) return
  if (current === 'done')
    return previous === 'starting' || previous === 'stopped' ? undefined : completed
  if (current === 'error') return failed
  if (current === 'blocked') return previous === 'confirm' ? undefined : waiting
  if (current === 'confirm' && previous === 'starting') return waiting
}

export class Notifier {
  private stopWatching?: () => void
  private rewatchTimer?: ReturnType<typeof setTimeout>
  private viewingUntil = new Map<string, number>()
  private turns = new Map<string, Turn>()
  private awaitingResponse = new Set<string>()
  private undeliveredTo = new Map<string, string>()
  private restingSinceMs = new Map<string, number>()
  private restBeforeTurnMs = new Map<string, number>()
  private announcementCount = 0
  private lastSent = new Map<string, number>()

  constructor(
    private dir: string,
    private events: HistoryEvents,
    private exchanges: Pick<
      Exchanges,
      'respondedSince' | 'requestedSince' | 'awaitsResponseSince' | 'leftUnanswered'
    >,
    private pullRequests: Pick<PullRequests, 'findOnBranch' | 'findMentioned'>,
    private reservations: Pick<DelegationReservations, 'outcomeOfFinishedTurn'>,
    private getHistory: typeof readConversation = readConversation,
    private getStatuses = agentStatuses,
    private send: (
      dir: string,
      target: PushTarget,
      message: PushMessage,
    ) => Promise<unknown> = sendPush,
  ) {}

  watchWhileSubscribed() {
    const subscribed = activeSubscriptions(this.dir).length > 0
    if (subscribed && !this.stopWatching && !this.rewatchTimer) this.watch()
    if (subscribed) return
    clearTimeout(this.rewatchTimer)
    this.rewatchTimer = undefined
    this.stopWatching?.()
    this.stopWatching = undefined
  }

  subscribe({ id, expires }: Session, registration: PushRegistration) {
    saveSubscription(this.dir, { ...registration, sessionId: id, expires })
    this.watchWhileSubscribed()
  }

  unsubscribe(sessionId: string) {
    removeSubscription(this.dir, 'sessionId', sessionId)
    this.watchWhileSubscribed()
  }

  setViewing(sessionId: string, agentId: string, viewing: boolean) {
    for (const [key, until] of this.viewingUntil)
      if (until <= Date.now()) this.viewingUntil.delete(key)
    const key = sessionId + '/' + agentId
    if (viewing) this.viewingUntil.set(key, Date.now() + viewingExpiryMs)
    else this.viewingUntil.delete(key)
  }

  private isViewing(sessionId: string, agentId: string) {
    return (this.viewingUntil.get(sessionId + '/' + agentId) ?? 0) > Date.now()
  }

  private watch() {
    let previous: AgentStatuses | undefined
    let active = true
    this.turns.clear()
    this.awaitingResponse.clear()
    this.undeliveredTo.clear()
    this.restingSinceMs.clear()
    this.restBeforeTurnMs.clear()
    const stop = this.events.watchInBackground(
      async () => {
        const observedMs = Date.now()
        const current = await this.readStatuses()
        if (!current || !active) return
        if (previous) this.announceChanges(previous, current)
        this.recordResting(current, observedMs)
        previous = current
      },
      () => {
        active = false
        this.stopWatching = undefined
        this.rewatchTimer = setTimeout(() => {
          this.rewatchTimer = undefined
          this.watchWhileSubscribed()
        }, rewatchDelayMs)
      },
    )
    this.stopWatching = () => {
      active = false
      stop()
    }
  }

  private async readStatuses() {
    try {
      const statuses = await this.getStatuses(savedAgents(this.dir), this.dir)
      if (Object.values(statuses).some(({ state }) => state === 'starting'))
        this.events.recheckAfterStartup()
      return statuses
    } catch (error) {
      console.error('notifications', error)
    }
  }

  private announceChanges(previous: AgentStatuses, current: AgentStatuses) {
    for (const [agentId, { state, title }] of Object.entries(current)) {
      const before = previous[agentId]
      if (!before) continue
      if (state === 'working' && before.state !== 'working' && before.state !== 'blocked')
        this.startTurn(agentId, before)
      const change = announcementFor(before.state, state)
      const announcement = change === completed ? this.finishTurn(agentId, before) : change
      if (announcement)
        runInBackground(
          'notifications',
          this.announce(agentId, title ?? before.title, announcement),
        )
    }
  }

  private recordResting(statuses: AgentStatuses, observedMs: number) {
    for (const [agentId, { state }] of Object.entries(statuses))
      if (state === 'working' || state === 'blocked') this.restingSinceMs.delete(agentId)
      else if (!this.restingSinceMs.has(agentId)) this.restingSinceMs.set(agentId, observedMs)
  }

  private startTurn(agentId: string, { sinceMs }: AgentStatus) {
    const previousEndMs = sinceMs ?? this.restingSinceMs.get(agentId) ?? Date.now()
    this.restBeforeTurnMs.set(agentId, previousEndMs)
    const recipientId = this.undeliveredTo.get(agentId)
    this.undeliveredTo.delete(agentId)
    const deliveredLate =
      recipientId !== undefined &&
      this.exchanges.requestedSince(agentId, recipientId, previousEndMs)
    if (this.awaitingResponse.delete(agentId) || deliveredLate) return
    this.turns.set(agentId, {
      previousEndMs,
      pullRequestsBefore: this.findPullRequests(agentId).catch(() => undefined),
    })
  }

  private finishTurn(agentId: string, { state, sinceMs }: AgentStatus) {
    const startedMs = state === 'working' ? sinceMs : undefined
    const restedSinceMs = this.restBeforeTurnMs.get(agentId) ?? startedMs
    this.restBeforeTurnMs.delete(agentId)
    if (
      startedMs !== undefined &&
      restedSinceMs !== undefined &&
      this.exchanges.awaitsResponseSince(agentId, restedSinceMs)
    ) {
      this.awaitingResponse.add(agentId)
      return
    }
    const reservedRequest = this.reservations.outcomeOfFinishedTurn(agentId)
    if (!reservedRequest) return this.completeTurn(agentId, startedMs)
    this.awaitingResponse.add(agentId)
    return this.completeUnlessSent(agentId, startedMs, reservedRequest)
  }

  private async completeUnlessSent(
    agentId: string,
    startedMs: number | undefined,
    reservedRequest: NonNullable<ReturnType<DelegationReservations['outcomeOfFinishedTurn']>>,
  ) {
    const outcome = await reservedRequest
    if (outcome === 'sent' || !this.awaitingResponse.has(agentId)) return
    this.awaitingResponse.delete(agentId)
    if (outcome === 'notSent') return this.completeTurn(agentId, startedMs)
    if (outcome.undeliveredTo) this.undeliveredTo.set(agentId, outcome.undeliveredTo)
    return completedWithUndeliveredRequest
  }

  private completeTurn(agentId: string, startedMs: number | undefined) {
    const turn = this.turns.get(agentId)
    this.turns.delete(agentId)
    if (startedMs !== undefined) {
      if (turn && this.exchanges.leftUnanswered(agentId, turn.previousEndMs, startedMs))
        return completedWithoutResponse
      if (this.exchanges.respondedSince(agentId, startedMs)) return
    }
    return this.describeCompletion(agentId, turn)
  }

  private pullRequestLookups(agentId: string) {
    const agent = findTarget(this.dir, agentId)
    if (!agent) return []
    const readMessages = async () => {
      await Bun.sleep(lastReplyRecordedMs)
      return messagesIn(await this.getHistory(agent))
    }
    return [
      () => this.pullRequests.findOnBranch(agent.cwd, true),
      () => this.pullRequests.findMentioned(agent.cwd, readMessages, true),
    ]
  }

  private async findPullRequests(agentId: string) {
    const found = await Promise.all(this.pullRequestLookups(agentId).map((lookUp) => lookUp()))
    return found.filter((pullRequest) => pullRequest !== null)
  }

  private async describeCompletion(agentId: string, turn?: Turn): Promise<Announcement> {
    try {
      for (const lookUp of this.pullRequestLookups(agentId)) {
        const current = await lookUp()
        if (!current || current.mergedAtMs !== null) continue
        const known = await turn?.pullRequestsBefore
        if (!known) return completedWithUnknownPullRequest
        const before = known.find(({ number }) => number === current.number)
        if (isNewOrUpdated(current, before))
          return { kinds: ['pullRequest'], text: `完了しました（PR #${current.number}）` }
      }
      return completed
    } catch {
      return completedWithUnknownPullRequest
    }
  }

  private async announce(
    agentId: string,
    title: string | undefined,
    announcement: Announcement | Promise<Announcement | undefined>,
  ) {
    const order = ++this.announcementCount
    const resolved = await announcement
    if (!resolved) return
    const { kinds, text } = resolved
    const project = projectList(this.dir).find(({ agents }) =>
      agents.some(({ id }) => id === agentId),
    )
    const agent = project?.agents.find(({ id }) => id === agentId)
    if (!project || !agent || agent.notificationsDisabled) return
    const named = agent.name !== providerLabels[agent.provider]
    const message = {
      title: named ? agent.name : agent.delegatedFrom?.promptName || title || agent.name,
      body: `${project.name} ${text}`,
      agentId,
      hash: agentHash(project.id, agentId),
    }
    const receivers = activeSubscriptions(this.dir).filter(
      ({ sessionId, mutedKinds }) =>
        kinds.some((kind) => !mutedKinds?.includes(kind)) &&
        !this.isViewing(sessionId, agentId) &&
        (this.lastSent.get(sessionId + '/' + agentId) ?? 0) < order,
    )
    for (const { sessionId } of receivers) this.lastSent.set(sessionId + '/' + agentId, order)
    await Promise.all(receivers.map((subscription) => this.deliver(subscription, message)))
  }

  private async deliver(subscription: DeviceSubscription, message: PushMessage) {
    try {
      await this.send(this.dir, subscription, message)
    } catch (error) {
      const status = error instanceof WebPushError ? error.statusCode : undefined
      if (status === 404 || status === 410) {
        removeSubscription(this.dir, 'endpoint', subscription.endpoint)
        this.watchWhileSubscribed()
      } else console.error('push notification', status ?? (error as Error).message)
    }
  }
}
