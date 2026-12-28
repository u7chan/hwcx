import type { Provider } from '../../shared/project'
import type { ProviderUsage, UsageWindows } from '../../shared/usage'
import { isCommandMissing } from '../terminal/installation'
import { readAgyUsage } from './agy'
import { readClaudeUsage } from './claude'
import { runCli, type RunCli } from './cli'
import { readCodexUsage } from './codex'
import { createLatestVersions } from './latest-version'

type Readers = Record<Provider, () => Promise<UsageWindows | null>>

const cliReaders: Readers = {
  claude: () => readClaudeUsage(),
  codex: readCodexUsage,
  agy: () => readAgyUsage(),
}

const displayOrder: Provider[] = ['claude', 'codex', 'agy']
const autoIntervalMs = 15 * 60_000
const manualIntervalMs = 60_000

async function readVersion(provider: Provider, run: RunCli) {
  const { exitCode, stdout } = await run(provider, '--version')
  if (exitCode !== 0) return null
  return (
    stdout
      .trim()
      .match(/^(?:codex-cli )?v?(\d+\.\d+\.\d+(?:-[\w.-]+)?)(?: \(Claude Code\))?$/)?.[1] ?? null
  )
}

export function createUsage(
  readers = cliReaders,
  now = Date.now,
  run = runCli,
  readLatestVersion = createLatestVersions(now),
) {
  const usages = new Map<Provider, ProviderUsage>()
  const attempts = new Map<Provider, { startedAt: number; done: Promise<void> }>()

  async function readVersions(provider: Provider) {
    const version = await readVersion(provider, run).catch(() => null)
    const latest = version && (await readLatestVersion(provider))
    const updateVersion = latest && Bun.semver.order(latest, version) > 0 ? latest : null
    return { version, updateVersion }
  }

  async function read(provider: Provider) {
    try {
      const [windows, versions] = await Promise.all([readers[provider](), readVersions(provider)])
      if (windows)
        usages.set(provider, { provider, ...versions, failed: false, ...windows, fetchedAt: now() })
      else usages.delete(provider)
    } catch (error) {
      if (isCommandMissing(error)) usages.delete(provider)
      else
        usages.set(provider, {
          provider,
          version: null,
          updateVersion: null,
          fiveHour: null,
          week: null,
          fetchedAt: null,
          ...usages.get(provider),
          failed: true,
        })
    }
  }

  function list() {
    return displayOrder.flatMap((provider) => usages.get(provider) ?? [])
  }

  async function refresh(manual: boolean) {
    const interval = manual ? manualIntervalMs : autoIntervalMs
    await Promise.all(
      displayOrder.map((provider) => {
        const last = attempts.get(provider)
        if (last && now() - last.startedAt < interval) return last.done
        const done = read(provider)
        attempts.set(provider, { startedAt: now(), done })
        return done
      }),
    )
    return list()
  }

  return { list, refresh }
}
