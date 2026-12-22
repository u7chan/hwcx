import type { DockerCache, DockerCachePruneFailure } from '../../shared/docker-cache'

const usageTimeoutMs = 20_000
const shownErrorLines = 10

type DiskUsage = { Type: string; Reclaimable: string }

function roundSize(dockerSize: string) {
  const [, amount, unit] = dockerSize.match(/^([\d.]+)([A-Za-z]+)/)!
  return `${amount!.includes('.') ? Number(amount).toFixed(1) : amount} ${unit}`
}

export function createDockerCache(docker = 'docker') {
  let pruning: Promise<DockerCachePruneFailure | null> | undefined

  async function run(args: string[], timeout?: number) {
    const child = Bun.spawn([docker, ...args], {
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
      timeout,
    })
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ])
    return { stdout, stderr, exitCode }
  }

  async function runPrune(): Promise<DockerCachePruneFailure | null> {
    try {
      const { stderr, exitCode } = await run(['builder', 'prune', '--all', '--force'])
      if (exitCode === 0) return null
      console.error(`docker-cache: prune exited with ${exitCode}\n${stderr}`)
      return {
        error: `ビルドキャッシュを削除できませんでした（終了コード ${exitCode}）`,
        errorTail: Bun.stripANSI(stderr).trim().split('\n').slice(-shownErrorLines).join('\n'),
      }
    } catch (error) {
      console.error('docker-cache', error)
      return { error: 'docker コマンドを実行できませんでした', errorTail: '' }
    }
  }

  return {
    async read(): Promise<DockerCache | null> {
      try {
        const { stdout, exitCode } = await run(
          ['system', 'df', '--format', '{{json .}}'],
          usageTimeoutMs,
        )
        if (exitCode !== 0) return null
        const usages: DiskUsage[] = stdout
          .trim()
          .split('\n')
          .map((line) => JSON.parse(line))
        const buildCache = usages.find(({ Type }) => Type === 'Build Cache')
        return buildCache ? { reclaimable: roundSize(buildCache.Reclaimable) } : null
      } catch {
        return null
      }
    },
    prune() {
      pruning ??= runPrune().finally(() => {
        pruning = undefined
      })
      return pruning
    },
  }
}
