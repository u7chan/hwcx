import { IsolationError } from './isolation-error'

const maxRemovalChecks = 10
const removalCheckIntervalMs = 100

export const confinement = [
  ...['--network', 'none', '--read-only', '--tmpfs', '/tmp:mode=1777'],
  ...['--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--pids-limit', '512'],
  ...['--user', `${process.getuid!()}:${process.getgid!()}`],
]

export function mount(source: string, target: string, { writable = false } = {}) {
  const fields = ['type=bind', `source=${source}`, `target=${target}`]
  if (!writable) fields.push('readonly')
  return ['--mount', fields.map((field) => `"${field.replaceAll('"', '""')}"`).join(',')]
}

export function environment(values: Record<string, string>) {
  return Object.entries(values).flatMap(([name, value]) => ['-e', `${name}=${value}`])
}

export async function forceRemoveContainers(namePattern: string) {
  const filter = `name=^/${namePattern}$`
  for (let check = 0; check < maxRemovalChecks; check++) {
    if (check) await Bun.sleep(removalCheckIntervalMs)
    const found = await Bun.$`docker container ls -aq --filter ${filter}`.quiet().nothrow()
    if (found.exitCode !== 0) break
    const ids = found.text().split('\n').filter(Boolean)
    if (!ids.length) return
    await Bun.$`docker rm -f ${ids}`.quiet().nothrow()
  }
  throw new IsolationError(
    '隔離環境を終了できませんでした。Docker の状態を確認してからお試しください',
  )
}
