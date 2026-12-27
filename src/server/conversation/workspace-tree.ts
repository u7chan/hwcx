import { lstat, readdir, realpath, stat } from 'node:fs/promises'
import { basename, relative, resolve, sep } from 'node:path'
import { maxTextPreviewBytes } from '../../shared/previews'
import { isCredentialFile } from './credential-files'

export type FileChange = 'U' | 'A' | 'M' | 'D' | '!'
export type FolderLink = { folder: string } | 'unlisted' | 'outside' | 'broken'
export type WorkspaceFile = {
  path: string
  change?: FileChange
  ignored?: boolean
  withheld?: 'hidden' | 'credential'
  folder?: boolean
  link?: FolderLink
  outOfReach?: boolean
  added?: number
  removed?: number
}

const submoduleMode = '160000'
const symlinkMode = '120000'

export async function gitOutput(cwd: string, ...args: string[]) {
  const git = Bun.spawn(['git', '--no-optional-locks', '--literal-pathspecs', ...args], {
    cwd,
    stdin: 'ignore',
    stderr: 'ignore',
  })
  const output = Buffer.from(await new Response(git.stdout).arrayBuffer())
  if ((await git.exited) !== 0) throw new Error()
  return output
}

export async function gitRecords(cwd: string, ...args: string[]) {
  return (await gitOutput(cwd, ...args, '-z')).toString().split('\0').filter(Boolean)
}

export async function emptyTree(cwd: string) {
  return (await gitOutput(cwd, 'hash-object', '-t', 'tree', '/dev/null')).toString().trim()
}

async function lastCommit(cwd: string) {
  try {
    await gitOutput(cwd, 'rev-parse', '--verify', '--quiet', 'HEAD')
    return 'HEAD'
  } catch {
    return emptyTree(cwd)
  }
}

export const plainDiff = ['--no-ext-diff', '--no-textconv', '--no-color', '--no-renames']

async function diffFromLastCommit(cwd: string, ...args: string[]) {
  return ['diff', ...plainDiff, ...args, await lastCommit(cwd)]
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

export function hunksOnly(output: Buffer) {
  if (output.length > maxTextPreviewBytes) return 'tooLarge'
  const bytes = output.toString('latin1')
  const hunksStart = bytes.search(/^@@ /m)
  if (hunksStart < 0) return Buffer.alloc(0)
  const withoutContextNames = bytes.slice(hunksStart).replace(/^(@@ .*? @@).*$/gm, '$1')
  return Buffer.from(withoutContextNames, 'latin1')
}

export async function workspaceDiff(cwd: string, path: string) {
  return hunksOnly(
    await gitOutput(cwd, ...(await diffFromLastCommit(cwd, '--unified=3')), '--', path),
  )
}

const visibleDotFolders = new Set(['.github', '.claude'])

export function isHiddenName(name: string) {
  return name.startsWith('.') && !visibleDotFolders.has(name)
}

export function isHidden(path: string) {
  return path.split('/').some(isHiddenName)
}

export function hasDotName(path: string) {
  return path.split('/').some((name) => name.startsWith('.'))
}

function topHiddenFolder(path: string) {
  const folders = path.split('/').slice(0, -1)
  const top = folders.findIndex(isHiddenName)
  return top < 0 ? null : folders.slice(0, top + 1).join('/') + '/'
}

export function withheldReason(path: string): WorkspaceFile['withheld'] {
  if (topHiddenFolder(path)) return 'hidden'
  return isCredentialFile(basename(path)) ? 'credential' : undefined
}

export function isTracked(cwd: string, path: string) {
  return Bun.spawnSync(['git', '--literal-pathspecs', 'ls-files', '--error-unmatch', '--', path], {
    cwd,
    stdout: 'ignore',
    stderr: 'ignore',
  }).success
}

export function isWithheld(cwd: string, path: string) {
  return !!withheldReason(path) && !isTracked(cwd, path)
}

function changeOf(status: string): FileChange {
  if (status === '??') return 'U'
  if (status.includes('U') || status === 'AA' || status === 'DD') return '!'
  if (status.includes('D')) return 'D'
  return status.includes('A') ? 'A' : 'M'
}

function untrackedFiles(tracked: Iterable<string>, untracked: string[], ignored: string[]) {
  const trackedFolders = new Set(Array.from(tracked, topHiddenFolder))
  const shown = new Set(
    untracked.map((path) => {
      const top = topHiddenFolder(path)
      return top && !trackedFolders.has(top) ? top : path
    }),
  )
  const folders = new Set([...shown, ...ignored].filter((path) => path.endsWith('/')))
  const insideFolder = (path: string) =>
    Array.from(path.matchAll(/\/(?!$)/g)).some(({ index }) => folders.has(path.slice(0, index + 1)))
  const entry = (path: string): WorkspaceFile => {
    const folder = path.endsWith('/')
    const withheld = folder ? (topHiddenFolder(path) ? 'hidden' : undefined) : withheldReason(path)
    return {
      path: folder ? path.slice(0, -1) : path,
      ...(withheld && { withheld }),
      ...(folder && { folder }),
    }
  }
  return [
    ...Array.from(shown)
      .filter((path) => !path.endsWith('/') || topHiddenFolder(path))
      .map((path) => ({ ...entry(path), change: 'U' as const })),
    ...ignored
      .filter((path) => !insideFolder(path))
      .map((path) => ({ ...entry(path), ignored: true })),
  ]
}

async function folderLink(root: string, path: string): Promise<FolderLink | undefined> {
  const entry = resolve(root, path)
  const info = await lstat(entry).catch(() => null)
  if (!info?.isSymbolicLink()) return undefined
  try {
    const target = await realpath(entry)
    if (target !== root && !target.startsWith(root + sep)) return 'outside'
    return (await stat(target)).isDirectory() ? { folder: relative(root, target) } : undefined
  } catch {
    return 'broken'
  }
}

function listedFolderLink(files: WorkspaceFile[], link: FolderLink): FolderLink {
  if (typeof link === 'string' || !link.folder) return link
  const target = link.folder + '/'
  const withheld = files.find((file) => file.folder && target.startsWith(file.path + '/'))
  if (withheld) return { folder: withheld.path }
  return files.some(({ path }) => path.startsWith(target)) ? link : 'unlisted'
}

export async function workspaceFiles(cwd: string): Promise<WorkspaceFile[]> {
  const [root, tracked, statuses, ignored, lines] = await Promise.all([
    realpath(cwd),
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
  const symlinks = new Set(
    tracked
      .filter((line) => line.startsWith(symlinkMode))
      .map((line) => line.slice(line.indexOf('\t') + 1)),
  )
  const outsideGit = untrackedFiles(paths, untracked, ignored)
  for (const [path, change] of changes) if (change === 'D') paths.add(path)
  const inGit = Array.from(paths, (path) => {
    const change = changes.get(path)
    return change ? { path, change, ...lines.get(path) } : { path }
  })
  const files: WorkspaceFile[] = [...inGit, ...outsideGit]
  return Promise.all(
    files.map(async (file) => {
      const mayBeLink = symlinks.has(file.path) || file.change || file.ignored
      if (!mayBeLink || file.folder || file.withheld) return file
      const link = await folderLink(root, file.path)
      return link ? { ...file, link: listedFolderLink(files, link) } : file
    }),
  )
}

export async function safeWorkspaceFolder(cwd: string, folder: string) {
  try {
    const root = await realpath(cwd)
    const entry = resolve(root, folder)
    const target = await realpath(entry)
    if (!target.startsWith(root + sep) || target !== entry) return null
    const rel = relative(root, target)
    if (isHidden(rel + '/')) return null
    return (await stat(target)).isDirectory() ? { root, target, rel } : null
  } catch {
    return null
  }
}

export async function workspaceFolderFiles(
  cwd: string,
  folder: string,
): Promise<WorkspaceFile[] | null> {
  const dir = await safeWorkspaceFolder(cwd, folder)
  if (!dir) return null
  const entries = await readdir(dir.target, { withFileTypes: true })
  const files: WorkspaceFile[] = []
  for (const entry of entries) {
    const path = `${dir.rel}/${entry.name}`
    if (entry.isDirectory()) {
      const withheld = isHiddenName(entry.name) ? ('hidden' as const) : undefined
      files.push({ path, folder: true, ignored: true, ...(withheld && { withheld }) })
    } else if (entry.isSymbolicLink()) {
      const link = await folderLink(dir.root, path)
      if (link) {
        const safeLink =
          typeof link === 'object' && link.folder && isHidden(link.folder + '/')
            ? ('unlisted' as const)
            : link
        files.push({ path, ignored: true, link: safeLink })
      } else {
        const target = await realpath(resolve(dir.root, path)).catch(() => null)
        const realRel = target?.startsWith(dir.root + sep) ? relative(dir.root, target) : null
        const withheld = (realRel && withheldReason(realRel)) || withheldReason(path)
        files.push({ path, ignored: true, ...(withheld && { withheld }) })
      }
    } else if (entry.isFile()) {
      const withheld = withheldReason(path)
      files.push({ path, ignored: true, ...(withheld && { withheld }) })
    }
  }
  return files
}
