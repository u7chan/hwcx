export type RuntimeTool = { name: string; version: string }

export type Runtime = {
  bun: string
  os: string
  hostname?: string
  image?: { size: number; created: string }
  kernel: string
  user: {
    name: string
    uid: number
    gid: number
    groups: string[]
    home: string
    shell: string | null
    hasSudo: boolean
  }
  tools: RuntimeTool[]
}
