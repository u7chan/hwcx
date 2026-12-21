export type PreviewPort = {
  port: number
  pid: number
  name: string
  command: string
  cwd: string
  startedAtMs: number
  agentId?: string
  projectId?: string
  worktreeId?: string
}

export type PreviewPorts = {
  range: { first: number; last: number } | null
  urls: string[]
  ports: PreviewPort[]
}
