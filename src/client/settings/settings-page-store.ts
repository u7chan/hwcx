import { computed } from 'hono/jsx/signal'
import {
  backToOpener,
  cancelLeaving,
  currentHash,
  navigate,
  openPage,
} from '../projects/navigation-store'

const topHash = '#settings'
const subpages = [
  'providers',
  'system-prompt',
  'environment',
  'isolation',
  'isolation/token',
  'isolation/chatgpt',
  'isolation/log',
  'isolation/log/detail',
  'isolation/log/detail/call',
  'delegation-prompts',
  'delegation-prompts/edit',
  'cli-mcp',
  'cli-mcp/tools',
  'registered-mcp',
  'registered-mcp/detail',
  'appearance',
  'notifications',
  'restart',
  'runtime',
] as const

export type SettingsPage = 'top' | (typeof subpages)[number]

function isSettingsHash(hash: string) {
  return hash === topHash || hash.startsWith(topHash + '/')
}

function hashOf(page: SettingsPage) {
  return page === 'top' ? topHash : `${topHash}/${page}`
}

export const settingsPage = computed<SettingsPage | null>(() => {
  const hash = currentHash.value
  if (!isSettingsHash(hash)) return null
  return subpages.find((page) => hashOf(page) === hash) ?? 'top'
})

export function parentPage(page: SettingsPage): SettingsPage | null {
  if (page === 'top') return null
  return subpages.findLast((parent) => page.startsWith(parent + '/')) ?? 'top'
}

export function openSettings() {
  if (settingsPage.value) navigate(topHash, 'GUI')
  else openPage(topHash)
}

export function openSettingsPage(page: SettingsPage) {
  openPage(hashOf(page))
}

export function leaveSettingsPage() {
  const parent = settingsPage.value && parentPage(settingsPage.value)
  backToOpener(parent ? hashOf(parent) : '')
}

export function stayOnSettingsPage() {
  cancelLeaving(isSettingsHash(location.hash))
}
