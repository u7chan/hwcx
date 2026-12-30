import type { Message } from './history'

type Request = { index: number; startedAtMs: number; interrupted?: boolean }
type Pending = Request & { running: boolean; ended: boolean }
type Snapshot = {
  threadPrefix: string
  messages: Message[]
  working: boolean
  blocked: boolean
  statusSinceMs?: number
}

const startupTimeoutMs = 10000

function recorded(message: Message | undefined, sinceMs: number) {
  return (
    message?.role === 'user' &&
    message.text.trim() === '/compact' &&
    message.timestampMs != null &&
    message.timestampMs >= Math.floor(sinceMs / 1000) * 1000
  )
}

function update(request: Pending, history: Snapshot, now: number) {
  const { index, startedAtMs } = request
  const { messages, working, blocked, statusSinceMs } = history
  const arrived = recorded(messages[index], startedAtMs)
  const current = messages[index]
  const next = messages[index + Number(arrived)]
  const finished = current?.turnEndStatus === 'interrupted' || current?.turnEndStatus === 'failed'
  const stopped = !working && (request.running || (statusSinceMs ?? 0) > startedAtMs)
  const expired = !working && now - startedAtMs >= startupTimeoutMs
  if (next || finished || blocked || stopped || expired) request.ended = true
  if (working) request.running = true
  return arrived
}

export class Compactions {
  private pending = new Map<string, Pending>()
  private unrecorded = new Map<string, Request[]>()

  constructor(private refresh: () => void) {}

  accept(agent: string, history: Snapshot, startedAtMs: number) {
    const key = agent + '/' + history.threadPrefix
    const previous = this.pending.get(key)
    if (previous && !recorded(history.messages[previous.index], previous.startedAtMs))
      this.unrecorded.set(key, [...(this.unrecorded.get(key) ?? []), previous])
    const request = { index: history.messages.length, startedAtMs, running: false, ended: false }
    this.pending.set(key, request)
    setTimeout(() => {
      if (this.pending.get(key) === request && !request.running && !request.ended) this.refresh()
    }, startupTimeoutMs).unref()
  }

  active(agent: string, threadPrefix: string) {
    const request = this.pending.get(agent + '/' + threadPrefix)
    return !!request && !request.ended
  }

  stop(agent: string, threadPrefix: string) {
    const request = this.pending.get(agent + '/' + threadPrefix)
    if (!request || request.ended) return
    request.ended = true
    request.interrupted = true
  }

  apply(agent: string, history: Snapshot, now = Date.now()) {
    const { threadPrefix, messages, working, statusSinceMs } = history
    const key = agent + '/' + threadPrefix
    const last = messages.at(-1)
    let compactingSinceMs =
      working &&
      statusSinceMs != null &&
      (!last?.turnEndStatus || last.turnEndStatus === 'working') &&
      recorded(last, statusSinceMs)
        ? (last?.timestampMs ?? undefined)
        : undefined
    const request = this.pending.get(key)
    const missing = this.unrecorded.get(key) ?? []
    const additions = [...missing]
    if (request) {
      const arrived = update(request, history, now)
      if (!arrived) additions.push(request)
      if (!request.ended) compactingSinceMs = request.startedAtMs
      else if (arrived) this.pending.delete(key)
      else if (request.interrupted || messages[request.index]) {
        this.unrecorded.set(key, additions)
        this.pending.delete(key)
      }
    }
    if (!additions.length) return { messages, compactingSinceMs }
    const result = [...messages]
    for (const [offset, { index, startedAtMs, interrupted }] of additions.entries())
      result.splice(index + offset, 0, {
        id: `compact-${startedAtMs}`,
        role: 'user',
        text: '/compact',
        timestampMs: startedAtMs,
        ...(interrupted ? { turnEndStatus: 'interrupted' as const } : {}),
      })
    return { messages: result, compactingSinceMs }
  }
}
