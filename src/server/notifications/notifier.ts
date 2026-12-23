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
import type { Exchanges } from '../messaging/exchanges'
import { projectList, savedAgents } from '../projects/agents'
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

type Announcement = { kind: NotificationKind; text: string }

const waiting: Announcement = { kind: 'attention', text: '入力待ちです' }
const failed: Announcement = { kind: 'attention', text: 'エラーで止まりました' }
const completed: Announcement = { kind: 'completed', text: '完了しました' }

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

  constructor(
    private dir: string,
    private events: HistoryEvents,
    private exchanges: Pick<Exchanges, 'respondedSince'>,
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
    this.stopWatching = this.events.watchInBackground(
      async () => {
        const current = await this.readStatuses()
        if (!current) return
        if (previous) this.announceChanges(previous, current)
        previous = current
      },
      () => {
        this.stopWatching = undefined
        this.rewatchTimer = setTimeout(() => {
          this.rewatchTimer = undefined
          this.watchWhileSubscribed()
        }, rewatchDelayMs)
      },
    )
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
      const announcement = announcementFor(before.state, state)
      if (announcement && !(state === 'done' && this.respondedDuringTurn(agentId, before)))
        runInBackground(
          'notifications',
          this.announce(agentId, title ?? before.title, announcement),
        )
    }
  }

  private respondedDuringTurn(agentId: string, { state, sinceMs }: AgentStatus) {
    return (
      state === 'working' &&
      sinceMs !== undefined &&
      this.exchanges.respondedSince(agentId, sinceMs)
    )
  }

  private async announce(agentId: string, title: string | undefined, { kind, text }: Announcement) {
    const project = projectList(this.dir).find(({ agents }) =>
      agents.some(({ id }) => id === agentId),
    )
    const agent = project?.agents.find(({ id }) => id === agentId)
    if (!project || !agent || agent.notificationsDisabled) return
    const named = agent.name !== providerLabels[agent.provider]
    const message = {
      title: named ? agent.name : title || agent.name,
      body: `${project.name} ${text}`,
      agentId,
      hash: agentHash(project.id, agentId),
    }
    await Promise.all(
      activeSubscriptions(this.dir)
        .filter(
          ({ sessionId, mutedKinds }) =>
            !mutedKinds?.includes(kind) && !this.isViewing(sessionId, agentId),
        )
        .map((subscription) => this.deliver(subscription, message)),
    )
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
