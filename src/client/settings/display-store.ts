import { computed, signal } from 'hono/jsx/signal'
import { readStorage, writeStorage } from '../storage'
import type { UsageDirection } from '../usage/usage-view'

export const showToolCalls = signal(readStorage('showToolCalls') !== 'off')

export function setShowToolCalls(show: boolean) {
  showToolCalls.value = show
  writeStorage('showToolCalls', show ? '' : 'off')
}

export type UsageDisplay = UsageDirection | 'hidden'

function storedUsageDisplay(): UsageDisplay {
  if (readStorage('showUsage') === 'off') return 'hidden'
  return readStorage('usageDirection') === 'remaining' ? 'remaining' : 'used'
}

export const usageDisplay = signal(storedUsageDisplay())
export const showUsage = computed(() => usageDisplay.value !== 'hidden')

export function setUsageDisplay(display: UsageDisplay) {
  usageDisplay.value = display
  writeStorage('showUsage', display === 'hidden' ? 'off' : '')
  writeStorage('usageDirection', display === 'remaining' ? display : '')
}

export const autoInterrupt = signal(readStorage('autoInterrupt') === 'on')

export function setAutoInterrupt(enabled: boolean) {
  autoInterrupt.value = enabled
  writeStorage('autoInterrupt', enabled ? 'on' : '')
}
