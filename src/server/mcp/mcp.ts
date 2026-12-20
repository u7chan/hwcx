import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import type {
  McpErrorCode,
  McpServer,
  McpSource,
  McpToggleRequest,
  ProviderMcpResult,
} from '../../shared/mcp'
import type { Provider } from '../../shared/project'
import { tools as builtinTools } from '../messaging/mcp'
import { readAgyMcp } from './agy'
import { readClaudeMcp, writeClaudeMcpToggle } from './claude'
import { readCodexMcp, writeCodexMcpToggle } from './codex'

const cacheTtlMs = 300_000

const sourceOrder: Record<McpSource, number> = {
  builtin: 0,
  user: 1,
  plugin: 2,
  connector: 3,
}

type ProviderReadResult = McpServer[] | { servers: McpServer[]; connectorsEnabled?: boolean }
type ProviderReaders = Record<Provider, (cwd: string) => Promise<ProviderReadResult>>
type ProviderWriters = Partial<
  Record<Provider, (cwd: string, request: McpToggleRequest) => Promise<void>>
>

const defaultReaders: ProviderReaders = {
  codex: (cwd) => readCodexMcp(cwd),
  claude: (cwd) => readClaudeMcp(cwd),
  agy: (cwd) => readAgyMcp(cwd),
}

const defaultWriters: ProviderWriters = {
  codex: (cwd, request) => writeCodexMcpToggle(cwd, request),
  claude: (_cwd, request) => writeClaudeMcpToggle(request),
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
  options: {
    readers?: Partial<ProviderReaders>
    writers?: ProviderWriters
    now?: () => number
    ttlMs?: number
  } = {},
) {
  const readers: ProviderReaders = { ...defaultReaders, ...options.readers }
  const writers: ProviderWriters = { ...defaultWriters, ...options.writers }
  const now = options.now ?? Date.now
  const ttlMs = options.ttlMs ?? cacheTtlMs
  const cache = new Map<Provider, { result: ProviderMcpResult; expiresAt: number }>()
  const inFlight = new Map<Provider, Promise<ProviderMcpResult>>()
  const generations = new Map<Provider, number>()
  const writeChains = new Map<Provider, Promise<unknown>>()

  function generationOf(provider: Provider) {
    return generations.get(provider) ?? 0
  }

  function invalidate(provider: Provider) {
    generations.set(provider, generationOf(provider) + 1)
    cache.delete(provider)
    inFlight.delete(provider)
  }

  async function load(provider: Provider): Promise<ProviderMcpResult> {
    const builtin = builtinMcpServer()
    try {
      const external = await withEmptyDir(dir, (cwd) => readers[provider](cwd))
      const servers = Array.isArray(external) ? external : external.servers
      const connectorsEnabled = Array.isArray(external) ? undefined : external.connectorsEnabled
      return {
        provider,
        servers: [builtin, ...sortExternalServers(servers)],
        ...(connectorsEnabled !== undefined ? { connectorsEnabled } : {}),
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
    const startGeneration = generationOf(provider)
    const task = load(provider)
      .then((result) => {
        if (!result.error && generationOf(provider) === startGeneration)
          cache.set(provider, { result, expiresAt: now() + ttlMs })
        return result
      })
      .finally(() => {
        if (inFlight.get(provider) === task) inFlight.delete(provider)
      })
    inFlight.set(provider, task)
    return task
  }

  function toggle(
    provider: Provider,
    request: McpToggleRequest,
  ): Promise<{ ok: true } | { ok: false; error: McpErrorCode }> {
    const writer = writers[provider]
    if (!writer) return Promise.resolve({ ok: false, error: 'failed' })
    const previous = writeChains.get(provider) ?? Promise.resolve()
    const run = previous.then(
      async (): Promise<{ ok: true } | { ok: false; error: McpErrorCode }> => {
        invalidate(provider)
        try {
          await withEmptyDir(dir, (cwd) => writer(cwd, request))
          invalidate(provider)
          return { ok: true }
        } catch (error) {
          return { ok: false, error: isNotInstalled(error) ? 'not-installed' : 'failed' }
        }
      },
    )
    const settled = run.then(
      () => undefined,
      () => undefined,
    )
    writeChains.set(provider, settled)
    return run
  }

  return { get, toggle }
}
