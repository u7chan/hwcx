import { effect, signal } from 'hono/jsx/signal'
import { providerLabels } from '../../shared/project'
import type { ProviderUsage } from '../../shared/usage'
import { api } from '../api'
import { showUsage } from '../settings/app-settings-store'
import { readStorage, writeStorage } from '../storage'

export const usages = signal<ProviderUsage[]>([])
export const refreshingUsage = signal(false)
export const now = signal(Date.now())
export const skeletonRowCount =
  Number(readStorage('usageRowCount')) || Object.keys(providerLabels).length

const minuteMs = 60_000
const oneSpinnerTurnMs = 800

function storeUsages(next: ProviderUsage[]) {
  usages.value = next
  if (next.length) writeStorage('usageRowCount', String(next.length))
}

export async function refreshUsage(manual: boolean) {
  refreshingUsage.value = true
  const oneSpinnerTurn = new Promise((resolve) => setTimeout(resolve, oneSpinnerTurnMs))
  try {
    if (!manual) {
      const cached = await api.usage.$get()
      if (cached.ok) storeUsages(await cached.json())
    }
    const refreshed = await api.usage.refresh.$post({ json: { manual } })
    if (refreshed.ok) storeUsages(await refreshed.json())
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
