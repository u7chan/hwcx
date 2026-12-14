export type GitRepository = { kind: 'remote'; url: string } | { kind: 'local'; path: string }

export type Worktree = {
  id: string
  path: string
  branch: string
}

export type Agent = {
  id: string
  name: string
  terminal?: boolean | 'tui'
  worktreeId: Worktree['id']
}

export type Project = {
  id: string
  name: string
  repository: GitRepository
  worktrees: Worktree[]
  agents: Agent[]
}
