import type { Provider } from '../../shared/project'
import type { ProviderUsage, UsageWindows } from '../../shared/usage'
import { readAgyUsage } from './agy'
import { readClaudeUsage } from './claude'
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

export function createUsage(readers = cliReaders, now = Date.now) {
  const usages = new Map<Provider, ProviderUsage>()
  const attempts = new Map<Provider, { startedAt: number; done: Promise<void> }>()

  async function read(provider: Provider) {
    try {
      const windows = await readers[provider]()
      if (windows) usages.set(provider, { provider, failed: false, ...windows, fetchedAt: now() })
      else usages.delete(provider)
    } catch (error) {
      if (isNotInstalled(error)) usages.delete(provider)
      else
        usages.set(provider, {
          provider,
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
