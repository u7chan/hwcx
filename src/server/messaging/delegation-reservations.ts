import {
  delegationWaitMinutes,
  type DelegationReservation,
  type DelegationResult,
  type DelegationTrigger,
} from '../../shared/delegation'
import { githubRepositoryUrl } from '../../shared/remote'
import type { HistoryEvents } from '../conversation/events'
import { readConversation, type Message } from '../conversation/history'
import type { PullRequest, PullRequests } from '../conversation/pull-request'
import { findTarget, type Target } from '../projects/agents'
import type { Launch, LaunchDelegation, NewAgentSettings } from '../projects/launch'
import { originUrl } from '../projects/repositories'
import { providers } from '../providers/providers'
import { readSettings, writeSettings } from '../settings'
import { findTerminal } from '../terminal/terminal'

type StoredReservation = {
  projectId: string
  agent: NewAgentSettings
  delegation: LaunchDelegation
  trigger: DelegationTrigger
  threadPrefix: string
  completedTurns: number
  waitingFor: 'currentTurn' | 'nextTurn' | 'newPullRequest'
  knownPullRequest?: Pick<PullRequest, 'number' | 'headCommit'>
  failure?: string
}

const rewatchDelayMs = 5000
const settledMs = 5000

const interruptedLaunch =
  '送信中に hwcx が再起動しました。エージェントの一覧を見て、届いていなければもう一度依頼してください'

const launchFailures: Record<Exclude<DelegationResult, 'sent'>, string> = {
  sentWithoutSourceInstruction:
    '依頼は送りましたが、この会話への指示を送れませんでした。回答が届いたら、進め方を伝えてください',
  waiting: `エージェントを追加しましたが、まだ依頼を送れていません。フォルダーの信頼確認などを${delegationWaitMinutes}分以内に済ませると、自動で送ります`,
  failed: 'エージェントを追加しましたが、依頼の送信を確認できませんでした',
}

export class DelegationReservations {
  private path: string
  private reservations: Map<string, StoredReservation>
  private launching = new Set<StoredReservation>()
  private settling = new Map<StoredReservation, ReturnType<typeof setTimeout>>()
  private stopWatching?: () => void
  private rewatchTimer?: ReturnType<typeof setTimeout>

  constructor(
    private dir: string,
    private events: Pick<HistoryEvents, 'watchInBackground' | 'changed'>,
    private launch: Launch,
    private pullRequests: Pick<PullRequests, 'find'>,
    private find: (agent: Target) => ReturnType<typeof findTerminal> = findTerminal,
    private getHistory: typeof readConversation = readConversation,
    private settleMs = settledMs,
  ) {
    this.path = dir + '/delegation-reservations.json'
    const stored = readSettings<StoredReservation[]>(this.path, [])
    this.reservations = new Map(stored.map((item) => [item.delegation.sourceAgentId, item]))
  }

  view(sourceAgentId: string): DelegationReservation | undefined {
    const reservation = this.reservations.get(sourceAgentId)
    if (!reservation) return
    const { agent, delegation, trigger, waitingFor, failure } = reservation
    const shown = {
      promptName: delegation.prompt.name,
      icon: delegation.prompt.icon,
      agentName: agent.name,
      provider: agent.provider,
      trigger,
    }
    if (this.launching.has(reservation)) return { ...shown, state: 'sending' }
    return { ...shown, state: waitingFor, ...(failure ? { failure } : {}) }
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
    let knownPullRequest
    if (trigger === 'pullRequest') {
      if (!githubRepositoryUrl(originUrl(source.cwd) ?? '')) return 'notGitHub'
      const existing = await this.pullRequests.find(
        source.cwd,
        async () => {
          const history = await this.getHistory(source)
          return history && typeof history === 'object' ? history.messages : []
        },
        true,
      )
      if (existing) knownPullRequest = { number: existing.number, headCommit: existing.headCommit }
    }
    if (this.isActive(sourceAgentId)) return 'exists'
    const busy = terminal.status === 'working' || terminal.status === 'blocked'
    this.reservations.set(sourceAgentId, {
      projectId,
      agent,
      delegation,
      trigger,
      threadPrefix: terminal.threadPrefix,
      completedTurns: terminal.completedTurns ?? 0,
      waitingFor: busy ? 'currentTurn' : 'nextTurn',
      knownPullRequest,
    })
    this.save()
    return 'reserved'
  }

  cancel(sourceAgentId: string) {
    const reservation = this.reservations.get(sourceAgentId)
    if (!reservation) return 'missing'
    if (this.launching.has(reservation)) return 'sending'
    this.remove(reservation)
    return 'cancelled'
  }

  watchWhilePending() {
    const pending = this.pending().length > 0
    if (pending && !this.stopWatching && !this.rewatchTimer) this.watch()
    if (pending) return
    clearTimeout(this.rewatchTimer)
    this.rewatchTimer = undefined
    this.stopWatching?.()
    this.stopWatching = undefined
  }

  private isActive(sourceAgentId: string) {
    const reservation = this.reservations.get(sourceAgentId)
    return !!reservation && (!reservation.failure || this.launching.has(reservation))
  }

  private isPending(reservation: StoredReservation) {
    const { sourceAgentId } = reservation.delegation
    return this.reservations.get(sourceAgentId) === reservation && !reservation.failure
  }

  private pending() {
    return [...this.reservations.values()].filter((item) => this.isPending(item))
  }

  private watch() {
    this.stopWatching = this.events.watchInBackground(
      async () => {
        await Promise.all(this.pending().map((item) => this.checkSafely(item)))
      },
      () => {
        this.stopWatching = undefined
        this.rewatchTimer = setTimeout(() => {
          this.rewatchTimer = undefined
          this.watchWhilePending()
        }, rewatchDelayMs)
      },
    )
  }

  private async checkSafely(reservation: StoredReservation) {
    try {
      await this.check(reservation)
    } catch (error) {
      console.error('delegation reservation', reservation.delegation.sourceAgentId, error)
    }
  }

  private async check(reservation: StoredReservation) {
    const source = findTarget(this.dir, reservation.delegation.sourceAgentId)
    const terminal = await (source && this.find(source))
    if (!this.isPending(reservation)) return
    if (!source) return this.remove(reservation)
    if (!terminal?.threadPrefix) return
    if (terminal.threadPrefix !== reservation.threadPrefix)
      return this.fail(reservation, '会話が切り替わったため、依頼を送りませんでした')
    const completedTurns = terminal.completedTurns ?? 0
    const terminalRestarted = completedTurns < reservation.completedTurns
    if (terminalRestarted) {
      reservation.completedTurns = completedTurns
      this.save()
    }
    const finished =
      (terminal.status === 'done' || terminal.status === 'idle') &&
      completedTurns > reservation.completedTurns
    if (!finished) {
      clearTimeout(this.settling.get(reservation))
      this.settling.delete(reservation)
      if (terminal.status === 'working' && reservation.waitingFor !== 'currentTurn') {
        reservation.waitingFor = 'currentTurn'
        this.save()
      }
      return
    }
    if (this.settling.has(reservation)) return
    this.settling.set(
      reservation,
      setTimeout(() => void this.finishTurn(reservation, source, completedTurns), this.settleMs),
    )
  }

  private async finishTurn(reservation: StoredReservation, source: Target, completedTurns: number) {
    try {
      const outcome = await this.turnOutcome(reservation, source)
      this.settling.delete(reservation)
      if (!this.isPending(reservation)) return
      if (outcome === 'working') return
      if (outcome === 'stopped')
        return this.fail(reservation, '作業が中断かエラーで終わったため、依頼を送りませんでした')
      if (outcome === 'ready') return await this.send(reservation)
      reservation.completedTurns = completedTurns
      reservation.waitingFor = outcome
      this.save()
      await this.checkSafely(reservation)
    } catch (error) {
      console.error('delegation reservation', source.id, error)
      this.settling.delete(reservation)
      if (this.isPending(reservation))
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
    const updated =
      current &&
      !current.merged &&
      (current.number !== knownPullRequest?.number ||
        current.headCommit !== knownPullRequest.headCommit)
    return updated ? 'ready' : 'newPullRequest'
  }

  private async send(reservation: StoredReservation) {
    this.launching.add(reservation)
    reservation.failure = interruptedLaunch
    this.save()
    let delegated: DelegationResult | undefined = 'failed'
    try {
      const { projectId, agent, delegation } = reservation
      delegated = (await this.launch(projectId, agent, { delegation })).delegated ?? 'failed'
    } finally {
      this.launching.delete(reservation)
      if (delegated === 'sent') this.reservations.delete(reservation.delegation.sourceAgentId)
      else reservation.failure = launchFailures[delegated]
      this.save()
    }
  }

  private fail(reservation: StoredReservation, failure: string) {
    clearTimeout(this.settling.get(reservation))
    this.settling.delete(reservation)
    reservation.failure = failure
    this.save()
  }

  private remove(reservation: StoredReservation) {
    clearTimeout(this.settling.get(reservation))
    this.settling.delete(reservation)
    this.reservations.delete(reservation.delegation.sourceAgentId)
    this.save()
  }

  private save() {
    writeSettings(this.path, [...this.reservations.values()])
    this.watchWhilePending()
    this.events.changed()
  }
}
