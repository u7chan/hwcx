import { effect, signal } from 'hono/jsx/signal'
import { providerLabels } from '../../shared/project'
import type { ProviderUsage } from '../../shared/usage'
import { api } from '../api'
import { showUsage } from '../settings/app-settings-store'
import { updateNow } from '../now-store'
import { readStorage, writeStorage } from '../storage'

export const usages = signal<ProviderUsage[]>([])
export const refreshingUsage = signal(false)
export const skeletonRowCount =
  Number(readStorage('usageRowCount')) || Object.keys(providerLabels).length

export const showResetTime = signal(readStorage('showResetTime') === 'true')

export function toggleResetTime() {
  showResetTime.value = !showResetTime.value
  writeStorage('showResetTime', String(showResetTime.value))
}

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
    updateNow()
    refreshingUsage.value = false
  }
}

export function watchUsage() {
  effect(() => {
    if (showUsage.value) void refreshUsage(false)
  })
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && showUsage.value) void refreshUsage(false)
  })
}
