import { signal } from 'hono/jsx/signal'
import { readStorage, writeStorage } from '../storage'
import type { UsageDirection } from '../usage/usage-view'

export const showToolCalls = signal(readStorage('showToolCalls') !== 'off')

export function setShowToolCalls(show: boolean) {
  showToolCalls.value = show
  writeStorage('showToolCalls', show ? '' : 'off')
}

export const showUsage = signal(readStorage('showUsage') !== 'off')

export function setShowUsage(show: boolean) {
  showUsage.value = show
  writeStorage('showUsage', show ? '' : 'off')
}

export const usageDirection = signal<UsageDirection>(
  readStorage('usageDirection') === 'remaining' ? 'remaining' : 'used',
)

export function setUsageDirection(direction: UsageDirection) {
  usageDirection.value = direction
  writeStorage('usageDirection', direction === 'remaining' ? direction : '')
}

export const autoInterrupt = signal(readStorage('autoInterrupt') === 'on')

export function setAutoInterrupt(enabled: boolean) {
  autoInterrupt.value = enabled
  writeStorage('autoInterrupt', enabled ? 'on' : '')
}
