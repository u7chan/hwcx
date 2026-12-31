import type { Delegation, DelegationTrigger } from './delegation'
import type { FavoritePrompt } from './favorite-prompt'
import type { SystemPromptOutdated } from './system-prompt'
import type { RemoteMcpServer } from './mcp'
import type { Isolation } from './isolation'

export type GitRepository =
  { kind: 'remote'; url: string } | { kind: 'local'; path: string; displayPath: string }

export const detachedHead = 'detached HEAD'

export type Worktree = {
  id: string
  path: string
  branch: string
  available?: boolean
}

export type Provider = 'codex' | 'claude' | 'agy'

export const providerLabels: Record<Provider, string> = {
  codex: 'Codex',
  claude: 'Claude Code',
  agy: 'Antigravity',
}

export function isProvider(value: unknown): value is Provider {
  return typeof value === 'string' && Object.hasOwn(providerLabels, value)
}

export const permissionLabels = {
  ask: '手動',
  edits: '編集許可',
  auto: '自動',
  plan: 'プラン',
  'read-only': '読み取り専用',
  bypass: 'フルアクセス',
  custom: 'カスタム',
}

export type PermissionMode = Exclude<keyof typeof permissionLabels, 'custom'>

export const permissionModes = {
  codex: ['read-only', 'ask', 'bypass'],
  claude: ['ask', 'auto', 'bypass'],
  agy: ['edits', 'bypass'],
} as const satisfies Record<Provider, readonly PermissionMode[]>

export function isPermissionMode(provider: Provider, mode: unknown): mode is PermissionMode {
  return permissionModes[provider].some((value) => value === mode)
}

export function canDisableSkills(provider: Provider) {
  return provider !== 'agy'
}

export const codexPostponedCompaction = { contextWindow: 872_000, threshold: 700_000 }

export type Agent = {
  paused?: true
  permissionMode?: PermissionMode
  skillsDisabled?: boolean
  compactionPostponed?: boolean
  remoteMcpServers?: RemoteMcpServer[]
  notificationsDisabled?: boolean
  delegatedFrom?: { agentId: string; promptName?: string }
  isolation?: Isolation
  favoritePathsOutOfReach?: string[]
  provider: Provider
  model?: string
  effort?: string
  id: string
  name: string
  worktreeId: Worktree['id']
}

export type NewAgent = Omit<
  Agent,
  'paused' | 'id' | 'remoteMcpServers' | 'delegatedFrom' | 'isolation'
> & {
  remoteMcpNames?: string[]
  delegation?: Delegation
  sourceAgentId?: string
}

export type AgentSettings = {
  model: string | undefined
  effort: string | undefined
  permissionMode: PermissionMode | undefined
  skillsDisabled: boolean
  remoteMcpNames: string[]
  previous: Pick<
    Agent,
    'model' | 'effort' | 'permissionMode' | 'skillsDisabled' | 'remoteMcpServers'
  >
  shown: CurrentSettings
}

export type CurrentSettings = Pick<Agent, 'model' | 'effort' | 'permissionMode'> & {
  modelConfirmed: boolean
  permissionRead: boolean
}

export function agentHash(projectId: string, agentId: string) {
  return `#chat/${encodeURIComponent(projectId)}/${encodeURIComponent(agentId)}`
}

export type AgentStatus = {
  paused?: true
  waitingTrigger?: DelegationTrigger
  delegating?: true
  state: string | null
  sinceMs?: number
  cacheExpiresAt?: number
  title?: string
  systemPromptOutdated?: SystemPromptOutdated
  isolationFolder?: string
  compactionPostponed?: true
  prompted?: true
}
export type AgentStatuses = Record<string, AgentStatus>

const inactiveStates = new Set(['idle', 'done', 'stopped'])

export function isInactive(status: AgentStatus | undefined) {
  return !!status?.state && inactiveStates.has(status.state)
}

export type RestartedAgents = Record<'restarted' | 'skipped' | 'failed', Agent['id'][]>

export type FavoritePath = { path: string; worktreeIds: Worktree['id'][] }

export type Project = {
  id: string
  name: string
  repository: GitRepository
  worktreeBase?: string
  worktrees: Worktree[]
  favoritePaths: FavoritePath[]
  favoritePrompts: FavoritePrompt[]
  agents: Agent[]
}

export type Model = {
  id: string
  resolvedId?: string
  name: string
  efforts: string[]
  defaultEffort?: string
  isDefault: boolean
}
export type Catalog = Record<Provider, Model[]>

export type BranchSync = {
  upstream: string
  gone: boolean
  ahead: number
  behind: number
}

export function defaultBranchName(project: Pick<Project, 'worktreeBase' | 'worktrees'>) {
  const base = project.worktreeBase
  return base && base !== 'HEAD' ? base.replace(/^origin\//, '') : project.worktrees[0]?.branch
}

export type CleanupWorktree = {
  id: string
  path: string
  branch: string
  updatedAt?: number
  available: boolean
  dirty: boolean
  inUse: boolean
  locked: boolean
  isMain: boolean
}

export type CleanupBranch = {
  name: string
  updatedAt?: number
  merged: boolean
  noCommits: boolean
  isDefault: boolean
  checkedOut: boolean
}

export type ProjectCleanupInfo = {
  defaultBranch?: string
  worktrees: CleanupWorktree[]
  branches: CleanupBranch[]
}

export type CleanupFailure = {
  kind: 'worktree' | 'branch'
  target: string
  label: string
  reason: string
}

export type CleanupResult = {
  deletedWorktrees: string[]
  deletedBranches: string[]
  failures: CleanupFailure[]
  cleanup: ProjectCleanupInfo
  projects: Project[]
}

export type AgentWorktreeBranch = {
  branch: string | null
  merged: boolean
  noCommits: boolean
}

export type UncommittedChanges = {
  count: number
  paths: string[]
  fingerprint: string
  containsRepository: boolean
}

export function isRemovableCleanupWorktree(tree: CleanupWorktree) {
  return !tree.isMain && !tree.inUse && !tree.locked && (!tree.available || !tree.dirty)
}
