import { signal } from 'hono/jsx/signal'

const now = signal(Date.now())
setInterval(() => {
  now.value = Date.now()
}, 1000)

export function formatElapsed(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000))
  const seconds = total % 60
  const minutes = Math.floor(total / 60) % 60
  const hours = Math.floor(total / 3600)
  if (hours > 0) return `${hours}h ${minutes}m`
  if (minutes > 0) return `${minutes}m ${seconds}s`
  return `${seconds}s`
}

export function Elapsed({ sinceMs }: { sinceMs: number }) {
  return <span class="elapsed">{formatElapsed(now.value - sinceMs)}</span>
}
