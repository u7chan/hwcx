export type FileChange = 'U' | 'A' | 'M' | '!'
export type WorkspaceFile = { path: string; change?: FileChange }

const submoduleMode = '160000'

async function gitRecords(cwd: string, ...args: string[]) {
  const git = Bun.spawn(['git', '--no-optional-locks', ...args, '-z'], {
    cwd,
    stdin: 'ignore',
    stderr: 'ignore',
  })
  const output = await new Response(git.stdout).text()
  if ((await git.exited) !== 0) throw new Error()
  return output.split('\0').filter(Boolean)
}

export function isHidden(path: string) {
  return path.split('/').some((part) => part.startsWith('.'))
}

export function isTracked(cwd: string, path: string) {
  return Bun.spawnSync(['git', '--literal-pathspecs', 'ls-files', '--error-unmatch', '--', path], {
    cwd,
    stdout: 'ignore',
    stderr: 'ignore',
  }).success
}

function changeOf(status: string): FileChange | 'deleted' {
  if (status === '??') return 'U'
  if (status.includes('U') || status === 'AA' || status === 'DD') return '!'
  if (status.includes('D')) return 'deleted'
  return status.includes('A') ? 'A' : 'M'
}

export async function workspaceFiles(cwd: string): Promise<WorkspaceFile[]> {
  const [tracked, statuses] = await Promise.all([
    gitRecords(cwd, 'ls-files', '--stage'),
    gitRecords(cwd, 'status', '--porcelain', '--untracked-files=all', '--no-renames'),
  ])
  const changes = new Map(statuses.map((line) => [line.slice(3), changeOf(line.slice(0, 2))]))
  const paths = new Set(
    tracked
      .filter((line) => !line.startsWith(submoduleMode))
      .map((line) => line.slice(line.indexOf('\t') + 1)),
  )
  for (const [path, change] of changes) {
    if (change === 'deleted') paths.delete(path)
    if (change === 'U' && !isHidden(path) && !path.endsWith('/')) paths.add(path)
  }
  return Array.from(paths, (path) => {
    const change = changes.get(path)
    return change && change !== 'deleted' ? { path, change } : { path }
  })
}
