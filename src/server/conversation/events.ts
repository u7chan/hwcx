import { createInterface } from 'node:readline'
import { Readable } from 'node:stream'
import type { Session } from '../auth/auth'
import { NotInstalledError, requireHc } from '../terminal/installation'
import { startupMs } from '../terminal/terminal'

type Listener = { sessionId?: string; refresh: () => void; close: () => void }
type Watcher = Pick<ReturnType<typeof startWatcher>, 'stdout' | 'kill'>

function oneAtATime(active: () => boolean, task: () => Promise<void>) {
  let running = false
  let requested = false
  return async () => {
    requested = true
    if (running) return
    running = true
    while (requested && active()) {
      requested = false
      try {
        await task()
      } catch (error) {
        console.error('hc events reader', error)
      }
    }
    running = false
  }
}

function startWatcher() {
  requireHc()
  return Bun.spawn(['hc', 'events', '--json', '--label', 'app=hwcx'], {
    stdout: 'pipe',
    stderr: 'ignore',
  })
}

const coalesceEventsMs = 350
export const rereadWhileWorkingMs = 2000

export class HistoryEvents {
  constructor(private start: () => Watcher = startWatcher) {}

  onTitle = new Map<string, (title: string) => void>()
  private listeners = new Set<Listener>()
  private watcher?: Watcher
  private timer?: ReturnType<typeof setTimeout>
  private startupTimer?: ReturnType<typeof setTimeout>

  private remove(listener: Listener) {
    if (!this.listeners.delete(listener)) return false
    if (!this.listeners.size) {
      clearTimeout(this.timer)
      this.timer = undefined
      clearTimeout(this.startupTimer)
      this.startupTimer = undefined
      this.watcher?.kill()
      this.watcher = undefined
    }
    return true
  }

  watchInBackground(read: () => Promise<void>, onClosed: () => void) {
    const listener: Listener = {
      refresh: oneAtATime(() => this.listeners.has(listener), read),
      close: () => {
        if (this.remove(listener)) onClosed()
      },
    }
    this.listeners.add(listener)
    listener.refresh()
    if (!this.watcher) void this.watch()
    return () => void this.remove(listener)
  }

  subscribe(
    session: Session,
    signal: AbortSignal,
    read: () => Promise<unknown>,
    isWorking = () => false,
  ) {
    let cancel: () => void
    let rereadTimer: ReturnType<typeof setTimeout> | undefined
    const body = new ReadableStream<Uint8Array>({
      start: (controller) => {
        const encoder = new TextEncoder()
        const cleanup = () => {
          if (!this.remove(listener)) return false
          clearInterval(heartbeat)
          clearTimeout(rereadTimer)
          signal.removeEventListener('abort', close)
          return true
        }
        const close = () => {
          if (cleanup()) controller.close()
        }
        const write = (data: string) => {
          if (session.revoked || session.expires <= Date.now()) return close()
          controller.enqueue(encoder.encode(data))
        }
        const active = () => this.listeners.has(listener)
        const refresh = oneAtATime(active, async () => {
          clearTimeout(rereadTimer)
          const update = await read()
          if (!active()) return
          if (update) write('data: ' + JSON.stringify(update) + '\n\n')
          if (isWorking() && active()) rereadTimer = setTimeout(refresh, rereadWhileWorkingMs)
        })
        const listener: Listener = { sessionId: session.id, refresh, close }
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
    for (const listener of this.listeners) if (listener.sessionId === id) listener.close()
  }

  changed() {
    if (!this.listeners.size || this.timer) return
    this.timer = setTimeout(() => {
      this.timer = undefined
      for (const listener of this.listeners) void listener.refresh()
    }, coalesceEventsMs)
  }

  recheckAfterStartup() {
    if (!this.listeners.size || this.startupTimer) return
    this.startupTimer = setTimeout(() => {
      this.startupTimer = undefined
      this.changed()
    }, startupMs)
  }

  private async watch() {
    let proc: Watcher | undefined
    try {
      proc = this.start()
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
    } catch (error) {
      if (this.watcher !== proc) return
      console.error('hc events', error)
      if (error instanceof NotInstalledError) return
    }
    if (this.watcher !== proc) return
    for (const listener of [...this.listeners]) listener.close()
  }
}
