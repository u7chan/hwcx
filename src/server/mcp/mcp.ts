import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import type { McpServer, McpSource, ProviderMcpResult } from '../../shared/mcp'
import type { Provider } from '../../shared/project'
import { tools as builtinTools } from '../messaging/mcp'
import { readAgyMcp } from './agy'
import { readClaudeMcp } from './claude'
import { readCodexMcp } from './codex'

const cacheTtlMs = 300_000

const sourceOrder: Record<McpSource, number> = {
  builtin: 0,
  user: 1,
  plugin: 2,
  connector: 3,
}

type ProviderReaders = Record<Provider, (cwd: string) => Promise<McpServer[]>>

const defaultReaders: ProviderReaders = {
  codex: (cwd) => readCodexMcp(cwd),
  claude: (cwd) => readClaudeMcp(cwd),
  agy: (cwd) => readAgyMcp(cwd),
}

export function builtinMcpServer(): McpServer {
  return {
    name: 'hwcx',
    source: 'builtin',
    status: 'enabled',
    tools: builtinTools.map(({ name, description }) => ({ name, description })),
  }
}

function isNotInstalled(error: unknown) {
  return (error as NodeJS.ErrnoException | null)?.code === 'ENOENT'
}

function sortExternalServers(servers: McpServer[]) {
  return [...servers].sort((a, b) => sourceOrder[a.source] - sourceOrder[b.source])
}

async function withEmptyDir<T>(dir: string, run: (cwd: string) => Promise<T>) {
  const base = dir + '/mcp-cwd'
  await mkdir(base, { recursive: true, mode: 0o700 })
  const emptyDir = await mkdtemp(base + '/run-')
  try {
    return await run(emptyDir)
  } finally {
    await rm(emptyDir, { recursive: true, force: true })
  }
}

export function createMcp(
  dir: string,
  options: { readers?: Partial<ProviderReaders>; now?: () => number; ttlMs?: number } = {},
) {
  const readers: ProviderReaders = { ...defaultReaders, ...options.readers }
  const now = options.now ?? Date.now
  const ttlMs = options.ttlMs ?? cacheTtlMs
  const cache = new Map<Provider, { result: ProviderMcpResult; expiresAt: number }>()
  const inFlight = new Map<Provider, Promise<ProviderMcpResult>>()

  async function load(provider: Provider): Promise<ProviderMcpResult> {
    const builtin = builtinMcpServer()
    try {
      const external = await withEmptyDir(dir, (cwd) => readers[provider](cwd))
      return {
        provider,
        servers: [builtin, ...sortExternalServers(external)],
      }
    } catch (error) {
      return {
        provider,
        servers: [builtin],
        error: isNotInstalled(error) ? 'not-installed' : 'failed',
      }
    }
  }

  function get(provider: Provider, refresh = false): Promise<ProviderMcpResult> {
    const running = inFlight.get(provider)
    if (running) return running
    if (refresh) {
      cache.delete(provider)
    } else {
      const cached = cache.get(provider)
      if (cached && now() < cached.expiresAt) return Promise.resolve(cached.result)
    }
    const task = load(provider)
      .then((result) => {
        if (!result.error) cache.set(provider, { result, expiresAt: now() + ttlMs })
        return result
      })
      .finally(() => {
        if (inFlight.get(provider) === task) inFlight.delete(provider)
      })
    inFlight.set(provider, task)
    return task
  }

  return { get }
}
