export type GitRepository = { kind: 'remote'; url: string } | { kind: 'local'; path: string }

export type Worktree = {
  id: string
  path: string
  branch: string
  available?: boolean
}

export type Provider = 'codex' | 'claude' | 'agy'

export type Agent = {
  closedAt?: number
  provider?: Provider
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
