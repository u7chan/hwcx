import type { Provider } from '../../shared/project'
import type { ProviderUsage, UsageWindows } from '../../shared/usage'
import { readAgyUsage } from './agy'
import { readClaudeUsage } from './claude'
import { runCli, type RunCli } from './cli'
import { readCodexUsage } from './codex'

type Readers = Record<Provider, () => Promise<UsageWindows | null>>

const cliReaders: Readers = {
  claude: () => readClaudeUsage(),
  codex: readCodexUsage,
  agy: () => readAgyUsage(),
}

const displayOrder: Provider[] = ['claude', 'codex', 'agy']
const autoIntervalMs = 15 * 60_000
const manualIntervalMs = 60_000

function isNotInstalled(error: unknown) {
  return (error as NodeJS.ErrnoException).code === 'ENOENT'
}

async function readVersion(provider: Provider, run: RunCli) {
  const { exitCode, stdout } = await run(provider, '--version')
  if (exitCode !== 0) return null
  return (
    stdout
      .trim()
      .match(/^(?:codex-cli )?v?(\d+\.\d+\.\d+(?:-[\w.-]+)?)(?: \(Claude Code\))?$/)?.[1] ?? null
  )
}

export function createUsage(readers = cliReaders, now = Date.now, run = runCli) {
  const usages = new Map<Provider, ProviderUsage>()
  const attempts = new Map<Provider, { startedAt: number; done: Promise<void> }>()

  async function read(provider: Provider) {
    try {
      const [windows, version] = await Promise.all([
        readers[provider](),
        readVersion(provider, run).catch(() => null),
      ])
      if (windows)
        usages.set(provider, { provider, version, failed: false, ...windows, fetchedAt: now() })
      else usages.delete(provider)
    } catch (error) {
      if (isNotInstalled(error)) usages.delete(provider)
      else
        usages.set(provider, {
          provider,
          version: null,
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
