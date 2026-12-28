import type { Provider } from '../../shared/project'

const agyPlatform = `${process.platform}_${process.arch === 'x64' ? 'amd64' : process.arch}`
const sources: Record<Provider, string> = {
  claude: 'https://registry.npmjs.org/@anthropic-ai/claude-code/latest',
  codex: 'https://registry.npmjs.org/@openai/codex/latest',
  agy: `https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/${agyPlatform}.json`,
}
const cacheMs = 3 * 60 * 60_000
const requestTimeoutMs = 5_000

async function fetchVersion(provider: Provider) {
  const response = await fetch(sources[provider], { signal: AbortSignal.timeout(requestTimeoutMs) })
  if (!response.ok) throw new Error(`Latest version request failed: ${response.status}`)
  return ((await response.json()) as { version?: unknown }).version
}

export function createLatestVersions(now = Date.now, load = fetchVersion) {
  const cached = new Map<Provider, { version: string; fetchedAt: number }>()

  return async (provider: Provider) => {
    const last = cached.get(provider)
    if (last && now() - last.fetchedAt < cacheMs) return last.version
    try {
      const version = await load(provider)
      if (typeof version === 'string' && /^\d+\.\d+\.\d+$/.test(version)) {
        cached.set(provider, { version, fetchedAt: now() })
        return version
      }
    } catch {}
    return last?.version ?? null
  }
}
