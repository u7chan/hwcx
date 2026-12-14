import { createInterface } from 'node:readline'
import { Readable } from 'node:stream'
import type { Session } from '../auth/auth'

type Listener = { session: Session; write: (data: string) => void; close: () => void }

function startWatcher() {
  return Bun.spawn(['hc', 'events', '--json', '--label', 'app=hwcx'], {
    stdout: 'pipe',
    stderr: 'ignore',
  })
}

export class HistoryEvents {
  constructor(
    private start: () => Pick<ReturnType<typeof startWatcher>, 'stdout' | 'kill'> = startWatcher,
  ) {}

  onTitle = new Map<string, (title: string) => void>()
  private listeners = new Set<Listener>()
  private watcher?: Pick<ReturnType<typeof startWatcher>, 'stdout' | 'kill'>
  private timer?: ReturnType<typeof setTimeout>

  subscribe(session: Session, signal: AbortSignal) {
    let cancel: () => void
    const body = new ReadableStream<Uint8Array>({
      start: (controller) => {
        const encoder = new TextEncoder()
        const cleanup = () => {
          if (!this.listeners.delete(listener)) return false
          clearInterval(heartbeat)
          signal.removeEventListener('abort', close)
          if (!this.listeners.size) {
            clearTimeout(this.timer)
            this.watcher?.kill()
            this.watcher = undefined
          }
          return true
        }
        const close = () => {
          if (cleanup()) controller.close()
        }
        const write = (data: string) => {
          if (session.revoked || session.expires <= Date.now()) return close()
          controller.enqueue(encoder.encode(data))
        }
        const listener = { session, write, close }
        this.listeners.add(listener)
        const heartbeat = setInterval(() => write(': keep-alive\n\n'), 15000)
        cancel = cleanup
        signal.addEventListener('abort', close, { once: true })
        if (signal.aborted) return close()
        write(': connected\n\n')
        if (this.listeners.size && !this.watcher) void this.watch()
      },
      cancel: () => cancel(),
    })
    return new Response(body, {
      headers: {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-store',
        'X-Accel-Buffering': 'no',
      },
    })
  }

  disconnect(id: string) {
    for (const listener of this.listeners) if (listener.session.id === id) listener.close()
  }

  changed() {
    if (!this.listeners.size) return
    clearTimeout(this.timer)
    // Coalesce status and turn events and let Codex flush its history.
    this.timer = setTimeout(() => {
      for (const listener of this.listeners) listener.write('data: refresh\n\n')
    }, 350)
  }

  private async watch() {
    try {
      const proc = this.start()
      this.watcher = proc
      let initial = true
      const lines = createInterface({ input: Readable.from(proc.stdout) })
      for await (const line of lines) {
        if (this.watcher !== proc) return
        const event = JSON.parse(line)
        if (event.params?.type === 'title')
          this.onTitle.get(event.params.terminal)?.(event.params.data.title)
        if (initial && event.terminals) {
          initial = false
          continue
        }
        if (
          event.terminals ||
          event.method === 'missed' ||
          ['status', 'turn', 'title', 'finished'].includes(event.params?.type)
        )
          this.changed()
      }
      if (this.watcher !== proc) return
    } catch {
      // Closing the stream lets EventSource reconnect and resync.
    }
    for (const listener of this.listeners) listener.close()
  }
}
