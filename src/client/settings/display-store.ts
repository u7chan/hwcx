import { signal } from 'hono/jsx/signal'
import { readStorage, writeStorage } from '../storage'

export const showToolCalls = signal(readStorage('showToolCalls') !== 'off')

export function setShowToolCalls(show: boolean) {
  showToolCalls.value = show
  writeStorage('showToolCalls', show ? '' : 'off')
}
