import type { RegisteredRemoteMcpServer } from './mcp'
import { providerLabels, type Provider } from './project'

export type ShownFolder = { path: string; directOnly: boolean }

export type GivenTools = { server: string; url: string; tools: string[] }

export type Isolation = {
  sourceAgentId: string
  folder: string
  shown: ShownFolder[]
  tools?: GivenTools[]
  unsentTask?: string
}

export type NewIsolatedAgent = {
  provider: Provider
  model?: string
  effort?: string
  folder: string
  createsFolder: boolean
  shown: ShownFolder[]
  tools: GivenTools[]
  task: string
}

export type Folder = { name: string; path: string; files: number; folders: Folder[] }

export const isolatedProviders = ['claude', 'agy'] as const satisfies readonly Provider[]
export type IsolatedProvider = (typeof isolatedProviders)[number]

type Mode = { enabled: boolean; agreed: boolean }

export type IsolationSettings = {
  claude: Mode & { tokenRegisteredAt?: number }
  agy: Mode & { loggedIn: boolean }
}

export function isIsolatedProvider(value: unknown): value is IsolatedProvider {
  return isolatedProviders.some((provider) => provider === value)
}

export function isolationUnavailableReason(settings: IsolationSettings, provider: Provider) {
  const label = providerLabels[provider]
  if (!isIsolatedProvider(provider)) return `${label} の隔離モードはまだ使えません`
  if (!settings[provider].enabled) return `${label} の隔離モードがオフです`
  if (provider === 'claude' && !settings.claude.tokenRegisteredAt) return '長期トークンが未登録です'
  if (provider === 'agy' && !settings.agy.loggedIn) return `${label} にログインしていません`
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

export function isRegisteredAs(
  { name, url, enabled }: RegisteredRemoteMcpServer,
  tools: Pick<GivenTools, 'server' | 'url'>,
) {
  return enabled && name === tools.server && url === tools.url
}

export function isInsideFolder(path: string, folder: string) {
  return !folder || path === folder || path.startsWith(folder + '/')
}
