import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import type { CapabilityGroup, CapabilitySource } from '../../shared/capabilities'
import { readHomeFile } from '../isolation/home-files'

export type CapabilityOrigin = { source: CapabilitySource; plugin?: string }

const sourceOrder: CapabilitySource[] = [
  'project',
  'user',
  'hwcx',
  'plugin',
  'connector',
  'claude-ai',
  'builtin',
  'other',
]

export function groupByOrigin<T extends { name: string }>(
  items: T[],
  originOf: (item: T) => CapabilityOrigin,
): CapabilityGroup[] {
  const groups = new Map<string, CapabilityGroup>()
  for (const item of items) {
    const { source, plugin } = originOf(item)
    const key = source + ':' + (plugin ?? '')
    const group = groups.get(key) ?? { source, ...(plugin ? { plugin } : {}), names: [] }
    group.names.push(item.name)
    groups.set(key, group)
  }
  return [...groups.values()].sort(
    (a, b) => sourceOrder.indexOf(a.source) - sourceOrder.indexOf(b.source),
  )
}

export function selfAndAncestors(directory: string) {
  const directories = [directory]
  while (dirname(directory) !== directory) directories.push((directory = dirname(directory)))
  return directories
}

export function directoriesUpToProjectRoot(cwd: string) {
  const directories = selfAndAncestors(cwd)
  const root = directories.findIndex((directory) => existsSync(join(directory, '.git')))
  return root < 0 ? [cwd] : directories.slice(0, root + 1)
}

export type SkillFile = { name: string; path: string }

function pluginHolding(path: string, pluginsDir: string) {
  if (path.startsWith(pluginsDir + '/'))
    return /^(?:cache\/[^/]+\/)?([^/]+)\//.exec(path.slice(pluginsDir.length + 1))?.[1]
  return /\/\.agents\/plugins\/([^/]+)\//.exec(path)?.[1]
}

export function skillFileOrigin(
  path: string,
  cwd: string,
  { builtinDir, pluginsDir }: { builtinDir: string; pluginsDir: string },
  home = homedir(),
): CapabilityOrigin {
  if (path.startsWith(builtinDir + '/')) return { source: 'builtin' }
  const plugin = pluginHolding(path, pluginsDir)
  if (plugin) return { source: 'plugin', plugin }
  const owner = /^(.*?)\/\.(?:agents|codex|gemini)\//.exec(path)?.[1]
  if (owner === home) return { source: 'user' }
  if (owner !== undefined && selfAndAncestors(cwd).includes(owner || '/'))
    return { source: 'project' }
  return { source: 'other' }
}

type McpConfig = {
  mcpServers?: object
  mcp_servers?: object
  projects?: Record<string, { mcpServers?: object }>
}

export async function configuredServerNames(
  path: string,
  parse: (content: string) => unknown,
  serversIn: (config: McpConfig) => object | undefined,
) {
  try {
    const content = await readHomeFile(path)
    return content === undefined ? [] : Object.keys(serversIn(parse(content) as McpConfig) ?? {})
  } catch {
    return []
  }
}
