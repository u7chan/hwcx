import { signal } from 'hono/jsx/signal'

const minuteMs = 60_000

export const now = signal(Date.now())

export function updateNow() {
  now.value = Date.now()
}

export function watchNow() {
  document.addEventListener('visibilitychange', updateNow)
  setInterval(updateNow, minuteMs)
}
