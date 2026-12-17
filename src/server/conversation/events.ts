import { createInterface } from 'node:readline'
import { Readable } from 'node:stream'
import type { Session } from '../auth/auth'
import { NotInstalledError, requireHc } from '../terminal/installation'
import { startupMs } from '../terminal/terminal'

type Listener = { session: Session; refresh: () => void; close: () => void }

function startWatcher() {
  requireHc()
  return Bun.spawn(['hc', 'events', '--json', '--label', 'app=hwcx'], {
    stdout: 'pipe',
    stderr: 'ignore',
  })
}

const coalesceEventsMs = 350

export class HistoryEvents {
  constructor(
    private start: () => Pick<ReturnType<typeof startWatcher>, 'stdout' | 'kill'> = startWatcher,
  ) {}

  onTitle = new Map<string, (title: string) => void>()
  private listeners = new Set<Listener>()
  private watcher?: Pick<ReturnType<typeof startWatcher>, 'stdout' | 'kill'>
  private timer?: ReturnType<typeof setTimeout>
  private startupTimer?: ReturnType<typeof setTimeout>

  subscribe(session: Session, signal: AbortSignal, read: () => Promise<unknown>) {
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
            this.timer = undefined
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
        let reading = false
        let pending = false
        const refresh = async () => {
          if (reading) {
            pending = true
            return
          }
          reading = true
          do {
            pending = false
            const update = await read()
            if (!this.listeners.has(listener)) return
            if (update) write('data: ' + JSON.stringify(update) + '\n\n')
          } while (pending && this.listeners.has(listener))
          reading = false
        }
        const listener = { session, refresh, close }
        this.listeners.add(listener)
        const heartbeat = setInterval(() => write(': keep-alive\n\n'), 15000)
        cancel = cleanup
        signal.addEventListener('abort', close, { once: true })
        if (signal.aborted) return close()
        write(': connected\n\n')
        void refresh()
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
    if (!this.listeners.size || this.timer) return
    this.timer = setTimeout(() => {
      this.timer = undefined
      for (const listener of this.listeners) void listener.refresh()
    }, coalesceEventsMs)
  }

  recheckAfterStartup() {
    if (this.startupTimer) return
    this.startupTimer = setTimeout(() => {
      this.startupTimer = undefined
      this.changed()
    }, startupMs)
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
    } catch (error) {
      console.error('hc events', error)
      if (error instanceof NotInstalledError) return
    }
    for (const listener of this.listeners) listener.close()
  }
}
