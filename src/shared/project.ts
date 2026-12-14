export type GitRepository = { kind: 'remote'; url: string } | { kind: 'local'; path: string }

export type Worktree = {
  id: string
  path: string
  branch: string
  available?: boolean
}

export type Provider = 'codex' | 'claude' | 'agy'

export type Agent = {
  provider?: Provider
  model?: string
  effort?: string
  id: string
  name: string
  terminal?: boolean
  worktreeId: Worktree['id']
}

export type Project = {
  id: string
  name: string
  repository: GitRepository
  worktrees: Worktree[]
  agents: Agent[]
}

export type Model = { id: string; name: string; efforts: string[]; defaultEffort?: string }
export type Catalog = Record<Provider, Model[]>

export const defaultModels = { codex: 'gpt-6-luna', agy: 'gemini-4-hydrogen', claude: 'haiku' }
