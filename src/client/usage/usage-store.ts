import { effect, signal } from 'hono/jsx/signal'
import type { ProviderUsage } from '../../shared/usage'
import { api } from '../api'
import { showUsage } from '../settings/display-store'

export const usages = signal<ProviderUsage[]>([])
export const refreshingUsage = signal(false)
export const now = signal(Date.now())

const minuteMs = 60_000
const oneSpinnerTurnMs = 800

export async function refreshUsage(manual: boolean) {
  refreshingUsage.value = true
  const oneSpinnerTurn = new Promise((resolve) => setTimeout(resolve, oneSpinnerTurnMs))
  try {
    if (!manual) {
      const cached = await api.usage.$get()
      if (cached.ok) usages.value = await cached.json()
    }
    const refreshed = await api.usage.refresh.$post({ json: { manual } })
    if (refreshed.ok) usages.value = await refreshed.json()
  } catch {
  } finally {
    await oneSpinnerTurn
    now.value = Date.now()
    refreshingUsage.value = false
  }
}

export function watchUsage() {
  effect(() => {
    if (showUsage.value) void refreshUsage(false)
  })
  document.addEventListener('visibilitychange', () => {
    now.value = Date.now()
    if (!document.hidden && showUsage.value) void refreshUsage(false)
  })
  setInterval(() => {
    now.value = Date.now()
  }, minuteMs)
}
