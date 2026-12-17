import { maxTextPreviewBytes } from '../../shared/previews'

export type FileChange = 'U' | 'A' | 'M' | 'D' | '!'
export type WorkspaceFile = {
  path: string
  change?: FileChange
  withheld?: 'ignored' | 'hidden'
  folder?: boolean
  added?: number
  removed?: number
}

const submoduleMode = '160000'

async function gitOutput(cwd: string, ...args: string[]) {
  const git = Bun.spawn(['git', '--no-optional-locks', '--literal-pathspecs', ...args], {
    cwd,
    stdin: 'ignore',
    stderr: 'ignore',
  })
  const output = Buffer.from(await new Response(git.stdout).arrayBuffer())
  if ((await git.exited) !== 0) throw new Error()
  return output
}

async function gitRecords(cwd: string, ...args: string[]) {
  return (await gitOutput(cwd, ...args, '-z')).toString().split('\0').filter(Boolean)
}

async function lastCommit(cwd: string) {
  try {
    await gitOutput(cwd, 'rev-parse', '--verify', '--quiet', 'HEAD')
    return 'HEAD'
  } catch {
    return (await gitOutput(cwd, 'hash-object', '-t', 'tree', '/dev/null')).toString().trim()
  }
}

async function diffFromLastCommit(cwd: string, ...args: string[]) {
  const plain = ['--no-ext-diff', '--no-textconv', '--no-color', '--no-renames']
  return ['diff', ...plain, ...args, await lastCommit(cwd)]
}

async function changedLines(cwd: string) {
  const records = await gitRecords(cwd, ...(await diffFromLastCommit(cwd, '--numstat')))
  return new Map(
    records.flatMap((record) => {
      const [, added, removed, path] = record.match(/^(\S+)\t(\S+)\t(.*)$/s) ?? []
      if (!path || added === '-') return []
      return [[path, { added: Number(added), removed: Number(removed) }]]
    }),
  )
}

export async function workspaceDiff(cwd: string, path: string) {
  const output = await gitOutput(cwd, ...(await diffFromLastCommit(cwd, '--unified=3')), '--', path)
  if (output.length > maxTextPreviewBytes) return 'tooLarge'
  const bytes = output.toString('latin1')
  const hunksStart = bytes.search(/^@@ /m)
  if (hunksStart < 0) return Buffer.alloc(0)
  const withoutContextNames = bytes.slice(hunksStart).replace(/^(@@ .*? @@).*$/gm, '$1')
  return Buffer.from(withoutContextNames, 'latin1')
}

const sharedGitNames = new Set(['.gitignore', '.gitattributes', '.github'])

function isHiddenName(name: string) {
  return name.startsWith('.') && !sharedGitNames.has(name)
}

export function isHidden(path: string) {
  return path.split('/').some(isHiddenName)
}

function topHiddenPath(path: string) {
  const names = path.split('/')
  return names.slice(0, names.findIndex(isHiddenName) + 1).join('/')
}

export function isTracked(cwd: string, path: string) {
  return Bun.spawnSync(['git', '--literal-pathspecs', 'ls-files', '--error-unmatch', '--', path], {
    cwd,
    stdout: 'ignore',
    stderr: 'ignore',
  }).success
}

function changeOf(status: string): FileChange {
  if (status === '??') return 'U'
  if (status.includes('U') || status === 'AA' || status === 'DD') return '!'
  if (status.includes('D')) return 'D'
  return status.includes('A') ? 'A' : 'M'
}

function withheldFiles(tracked: Iterable<string>, untracked: string[], ignored: string[]) {
  const partlyTracked = new Set(Array.from(tracked).filter(isHidden).map(topHiddenPath))
  const hidden = untracked.filter(isHidden).map((path) => {
    const top = topHiddenPath(path)
    return top === path || partlyTracked.has(top) ? path : top + '/'
  })
  const folders = new Set([...hidden, ...ignored].filter((path) => path.endsWith('/')))
  const insideFolder = (path: string) =>
    Array.from(path.matchAll(/\/(?!$)/g)).some(({ index }) => folders.has(path.slice(0, index + 1)))
  const withheld = (path: string, reason: WorkspaceFile['withheld']): WorkspaceFile => ({
    path: path.replace(/\/$/, ''),
    withheld: reason,
    folder: path.endsWith('/'),
  })
  return [
    ...Array.from(new Set(hidden), (path) => ({
      ...withheld(path, 'hidden'),
      change: 'U' as const,
    })),
    ...ignored.filter((path) => !insideFolder(path)).map((path) => withheld(path, 'ignored')),
  ]
}

export async function workspaceFiles(cwd: string): Promise<WorkspaceFile[]> {
  const [tracked, statuses, ignored, lines] = await Promise.all([
    gitRecords(cwd, 'ls-files', '--stage'),
    gitRecords(cwd, 'status', '--porcelain', '--untracked-files=all', '--no-renames'),
    gitRecords(cwd, 'ls-files', '--others', '--ignored', '--exclude-standard', '--directory'),
    changedLines(cwd),
  ])
  const changes = new Map(statuses.map((line) => [line.slice(3), changeOf(line.slice(0, 2))]))
  const untracked = Array.from(changes.keys()).filter((path) => changes.get(path) === 'U')
  const paths = new Set(
    tracked
      .filter((line) => !line.startsWith(submoduleMode))
      .map((line) => line.slice(line.indexOf('\t') + 1)),
  )
  const withheld = withheldFiles(paths, untracked, ignored)
  for (const [path, change] of changes) if (change === 'D') paths.add(path)
  for (const path of untracked) if (!isHidden(path) && !path.endsWith('/')) paths.add(path)
  const visible = Array.from(paths, (path) => {
    const change = changes.get(path)
    return change ? { path, change, ...lines.get(path) } : { path }
  })
  return [...visible, ...withheld]
}
