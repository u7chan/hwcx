import type { Isolation } from '../../shared/isolation'
import type { Target } from '../projects/agents'

export type IsolatedTarget = Target & { isolation: Isolation & { dir: string } }

export type Credentials = { env?: Record<string, string>; files?: Record<string, string> }

export type HomeFiles = { replaced: Record<string, string>; initial?: Record<string, string> }

export type ModelRelay = {
  path: string
  host: string
  open(socketPath: string, dir: string, onForward: () => void): { stop(force?: boolean): unknown }
}

export type IsolatedCli = {
  hosts: readonly string[]
  env: Record<string, string>
  credentials(dir: string): Credentials
  secretPattern?: RegExp
  program?(): { source: string; target: string }
  modelRelay?: ModelRelay
  homeFiles(agent: IsolatedTarget, guide: string, dir: string): HomeFiles
  sharedFolders: { source: string; path: string }[]
  toolFolders?: { source: string; target: string }[]
  options(
    agent: IsolatedTarget,
    launch: { dir: string; resumedThread?: string; task?: string },
  ): string[]
}

export const toolPath = '/mcp/'
export const relayUrl = 'http://127.0.0.1:3128'

export function givenMcpUrls({ isolation }: IsolatedTarget) {
  return Object.fromEntries(
    (isolation.tools ?? []).map(({ server }) => [server, relayUrl + toolPath + server]),
  )
}
