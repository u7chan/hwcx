export type GitRepository =
  { kind: 'remote'; url: string } | { kind: 'local'; path: string; displayPath: string }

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

export type Agent = {
  provider: Provider
  model?: string
  effort?: string
  id: string
  name: string
  worktreeId: Worktree['id']
}

export type AgentStatus = { state: string | null; sinceMs?: number }
export type AgentStatuses = Record<string, AgentStatus>

export type Project = {
  id: string
  name: string
  repository: GitRepository
  worktreeBase?: string
  worktrees: Worktree[]
  agents: Agent[]
}

export type Model = { id: string; name: string; efforts: string[]; defaultEffort?: string }
export type Catalog = Record<Provider, Model[]>

export type BranchSync = {
  upstream: string
  gone: boolean
  ahead: number
  behind: number
}

export function defaultBranchName(project: Project) {
  const base = project.worktreeBase
  return base && base !== 'HEAD' ? base.replace(/^origin\//, '') : project.worktrees[0]?.branch
}
