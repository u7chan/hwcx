import type { RegisteredRemoteMcpServer } from './mcp'
import { providerLabels, type Provider } from './project'

export type ShownFolder = { path: string; directOnly: boolean; file?: boolean }

export type GivenTools = {
  server: string
  url: string
  tools: string[]
  descriptions?: Record<string, string>
}

export type Isolation = {
  sourceAgentId: string
  agentCreatesFolder?: boolean
  folder: string
  shown: ShownFolder[]
  tools?: GivenTools[]
  browserDisabled?: boolean
  unsentTask?: string
}

export type NewIsolatedAgent = {
  provider: Provider
  model?: string
  effort?: string
  agentCreatesFolder?: boolean
  folder: string
  createsFolder: boolean
  shown: ShownFolder[]
  tools: GivenTools[]
  browserDisabled?: boolean
  task: string
}

export type Folder = {
  name: string
  path: string
  files: number
  fileNames?: string[]
  links?: { name: string; target: string }[]
  folders: Folder[]
}

export const isolatedProviders = ['claude', 'agy', 'codex'] as const satisfies readonly Provider[]
export type IsolatedProvider = (typeof isolatedProviders)[number]

type Mode = { enabled: boolean; agreed: boolean }

export type ChatGptLogin = { account: string; loggedInAt: number; expiresAt: number }

export type IsolationSettings = {
  claude: Mode & { tokenRegisteredAt?: number }
  agy: Mode & { loggedIn: boolean }
  codex: Mode & { login?: ChatGptLogin }
}

export function isLoginExpired({ expiresAt }: ChatGptLogin, now = Date.now()) {
  return expiresAt <= now
}

export function isIsolatedProvider(value: unknown): value is IsolatedProvider {
  return isolatedProviders.some((provider) => provider === value)
}

export function isolationUnavailableReason(settings: IsolationSettings, provider: Provider) {
  const label = providerLabels[provider]
  if (!settings[provider].enabled) return `${label} の隔離モードがオフです`
  if (provider === 'claude' && !settings.claude.tokenRegisteredAt) return '長期トークンが未登録です'
  if (provider === 'agy' && !settings.agy.loggedIn) return `${label} にログインしていません`
  if (provider !== 'codex') return
  if (!settings.codex.login) return 'ChatGPT にログインしていません'
  if (isLoginExpired(settings.codex.login)) return 'ChatGPT のログインの期限が切れています'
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
