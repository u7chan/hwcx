import type { Provider } from './project'

export type ShownFolder = { path: string; directOnly: boolean }

export type Isolation = {
  sourceAgentId: string
  folder: string
  shown: ShownFolder[]
  masked?: string[]
  unsentTask?: string
}

export type NewIsolatedAgent = {
  provider: Provider
  model?: string
  effort?: string
  folder: string
  createsFolder: boolean
  shown: ShownFolder[]
  task: string
}

export type Folder = { name: string; path: string; files: number; folders: Folder[] }

export type IsolationSettings = {
  claude: { enabled: boolean; agreed: boolean; tokenRegisteredAt?: number }
}

export const maxTaskLength = 10_000
export const expiryNoticeDays = 30
const dayMs = 86_400_000

export function tokenExpiresAt(registeredAt: number) {
  const date = new Date(registeredAt)
  return date.setFullYear(date.getFullYear() + 1)
}

export function daysUntilTokenExpiry(registeredAt: number, now = Date.now()) {
  return Math.ceil((tokenExpiresAt(registeredAt) - now) / dayMs)
}

export function isInsideFolder(path: string, folder: string) {
  return !folder || path === folder || path.startsWith(folder + '/')
}
