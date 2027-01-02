import { statfs } from 'node:fs/promises'
import type { TempUsage } from '../../shared/temp-usage'

const defaults = { tempDir: '/tmp', du: 'du', timeoutMs: 20_000 }

export function createTempUsage(overrides: Partial<typeof defaults> = {}) {
  const { tempDir, du, timeoutMs } = { ...defaults, ...overrides }

  return {
    async read(): Promise<TempUsage | null> {
      try {
        const child = Bun.spawn([du, '-skx', tempDir], {
          stdin: 'ignore',
          stdout: 'pipe',
          stderr: 'ignore',
          timeout: timeoutMs,
        })
        const [usedKilobytes] = (await new Response(child.stdout).text()).match(/^\d+/) ?? []
        if (!usedKilobytes) return null
        const { bavail, bsize } = await statfs(tempDir)
        return { usedBytes: Number(usedKilobytes) * 1024, freeBytes: bavail * bsize }
      } catch {
        return null
      }
    },
  }
}
