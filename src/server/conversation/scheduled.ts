import type { ScheduledMessage } from '../../shared/scheduled'
import { runInBackground } from '../background'
import { findTarget } from '../projects/agents'
import { readSettings, writeSettings } from '../settings'
import { sendMessage } from '../terminal/messages'
import type { HistoryEvents } from './events'
import type { MessageQueues } from './queue'

type StoredSchedule = ScheduledMessage & { agentId: string; threadPrefix: string }

const checkIntervalMs = 30_000

const failureReasons = {
  working: '別の送信と重なったため送信しませんでした',
  blocked: '入力待ちだったため送信しませんでした',
  unavailable: 'エージェントが起動していなかったため送信しませんでした',
  changed: '会話が切り替わっていたため送信しませんでした',
  unknownCommand: 'CLIにないコマンドだったため送信しませんでした',
}

function outgoingScheduledText(text: string) {
  return text.startsWith('/') ? ' ' + text : text
}

export class ScheduledMessages {
  private path: string
  private schedules: Map<string, StoredSchedule>
  private firing = new Set<string>()

  constructor(
    private dir: string,
    private events: HistoryEvents,
    private queues: MessageQueues,
    private send = sendMessage,
  ) {
    this.path = dir + '/scheduled-messages.json'
    const stored = readSettings<StoredSchedule[]>(this.path, [])
    this.schedules = new Map(stored.map((schedule) => [schedule.agentId, schedule]))
  }

  start() {
    setInterval(
      () => runInBackground('scheduled messages', this.fireDue()),
      checkIntervalMs,
    ).unref()
  }

  view(agentId: string): ScheduledMessage | undefined {
    const schedule = this.schedules.get(agentId)
    if (!schedule) return
    const { text, dueAtMs, failure } = schedule
    return failure ? { text, dueAtMs, failure } : { text, dueAtMs }
  }

  add(agentId: string, text: string, threadPrefix: string, dueAtMs: number) {
    if (this.schedules.has(agentId)) return false
    this.schedules.set(agentId, { agentId, text, threadPrefix, dueAtMs })
    this.save()
    return true
  }

  cancel(agentId: string) {
    const schedule = this.schedules.get(agentId)
    if (!schedule) return 'missing'
    if (this.firing.has(agentId)) return 'firing'
    this.schedules.delete(agentId)
    this.save()
    return schedule.text
  }

  async fireDue(now = Date.now()) {
    const due = [...this.schedules.values()].filter(
      (schedule) =>
        !schedule.failure && schedule.dueAtMs <= now && !this.firing.has(schedule.agentId),
    )
    await Promise.all(due.map((schedule) => this.fire(schedule)))
  }

  private async fire(schedule: StoredSchedule) {
    this.firing.add(schedule.agentId)
    try {
      const failure = await this.deliver(schedule)
      if (failure) this.schedules.set(schedule.agentId, { ...schedule, failure })
      else this.schedules.delete(schedule.agentId)
    } catch (error) {
      console.error('scheduled message', error)
      this.schedules.set(schedule.agentId, {
        ...schedule,
        failure: '送信結果を確認できませんでした。TUIを確認してください',
      })
    } finally {
      this.firing.delete(schedule.agentId)
      this.save()
      this.events.changed()
    }
  }

  private async deliver({ agentId, text, threadPrefix }: StoredSchedule) {
    const agent = findTarget(this.dir, agentId)
    if (!agent) return null
    if (agent.paused) return failureReasons.unavailable
    const message = outgoingScheduledText(text)
    const sentAtMs = Date.now()
    const result = await this.send(message, this.events, threadPrefix, agent)
    if (result === 'queued') this.queues.add(agentId, message, sentAtMs)
    if (result === 'sent' || result === 'queued') return null
    return failureReasons[result]
  }

  private save() {
    writeSettings(this.path, [...this.schedules.values()])
  }
}
