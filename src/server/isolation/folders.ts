import { constants } from 'node:fs'
import {
  copyFile,
  lstat,
  mkdir,
  open,
  readdir,
  readlink,
  realpath,
  symlink,
} from 'node:fs/promises'
import { basename, dirname, relative } from 'node:path'
import { isInsideFolder, type Folder, type ShownFolder } from '../../shared/isolation'
import { IsolationError } from './isolation-error'

const copiesAtOnce = 32
const envFile = /^\.env(?:rc|\..+)?$/i
const exampleFile = /\.(?:example|sample|template|dist)$/i

export function isWithheld(path: string) {
  const names = path.split('/')
  const name = names.at(-1)!
  return (
    names.includes('node_modules') ||
    names.includes('.git') ||
    (envFile.test(name) && !exampleFile.test(name))
  )
}

function folderOf(path: string) {
  const folder = dirname(path)
  return folder === '.' ? '' : folder
}

async function findRealFolder(root: string, folder: string) {
  const expected = [await realpath(root), folder].filter(Boolean).join('/')
  const actual = await realpath(root + '/' + folder).catch(() => null)
  if (actual === expected && (await lstat(actual)).isDirectory()) return actual
}

export async function requireRealFolder(root: string, folder: string) {
  const found = await findRealFolder(root, folder)
  if (!found) throw new IsolationError(`${folder || basename(root)} をフォルダーとして開けません`)
  return found
}

async function listFiles(root: string) {
  const output = await Bun.$`git -C ${root} ls-files -co --exclude-standard -z`.quiet().text()
  const paths = [...new Set(output.split('\0'))].filter((path) => path && !isWithheld(path))
  const realFolders = new Set<string>()
  for (const folder of new Set(paths.map(folderOf)))
    if (await findRealFolder(root, folder)) realFolders.add(folder)
  return paths.filter((path) => realFolders.has(folderOf(path)))
}

export async function readFolders(root: string): Promise<Folder> {
  const top: Folder = { name: basename(root), path: '', files: 0, folders: [] }
  const known = new Map([['', top]])
  function find(path: string): Folder {
    const existing = known.get(path)
    if (existing) return existing
    const folder = { name: basename(path), path, files: 0, folders: [] }
    known.set(path, folder)
    find(folderOf(path)).folders.push(folder)
    return folder
  }
  for (const path of await listFiles(root)) find(folderOf(path)).files++
  for (const { folders } of known.values())
    folders.sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }))
  return top
}

function isShown(path: string, shown: ShownFolder[]) {
  const folder = folderOf(path)
  return shown.some((item) =>
    item.directOnly ? folder === item.path : isInsideFolder(folder, item.path),
  )
}

export async function copyRegularFile(from: string, to: string) {
  const flags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
  const file = await open(from, flags).catch(() => null)
  if (!file) return
  try {
    const opened = `/proc/self/fd/${file.fd}`
    if (!(await file.stat()).isFile() || (await readlink(opened)) !== from) return
    await mkdir(dirname(to), { recursive: true })
    await copyFile(opened, to)
  } finally {
    await file.close()
  }
}

async function copyLink(path: string, from: string, to: string, copied: ReadonlySet<string>) {
  const root = from.slice(0, -path.length)
  const target = await realpath(from).catch(() => '')
  const targetPath = target.startsWith(root) && target.slice(root.length)
  if (!targetPath || !copied.has(targetPath)) return
  await mkdir(dirname(to), { recursive: true })
  await symlink(relative(dirname(path), targetPath), to)
}

async function copyEntry(
  root: string,
  destination: string,
  path: string,
  copied: ReadonlySet<string>,
) {
  const from = root + '/' + path
  const to = destination + '/' + path
  const entry = await lstat(from).catch(() => null)
  if (entry?.isSymbolicLink()) await copyLink(path, from, to, copied)
  else if (entry?.isFile()) await copyRegularFile(from, to)
}

export async function copyShownFolders(
  root: string,
  destination: string,
  { folder, shown }: { folder: string; shown: ShownFolder[] },
) {
  await mkdir(destination + '/' + folder, { recursive: true })
  if (!shown.length) return
  const paths = (await listFiles(root)).filter(
    (path) => isShown(path, shown) && !isInsideFolder(path, folder),
  )
  const realRoot = await realpath(root)
  const copied = new Set(paths)
  for (let start = 0; start < paths.length; start += copiesAtOnce)
    await Promise.all(
      paths
        .slice(start, start + copiesAtOnce)
        .map((path) => copyEntry(realRoot, destination, path, copied)),
    )
}

export async function findWithheld(root: string, folder: string) {
  const found: { path: string; isFolder: boolean }[] = []
  async function visit(directory: string) {
    for (const entry of await readdir(root + '/' + directory, { withFileTypes: true })) {
      const path = directory + '/' + entry.name
      if (isWithheld(entry.name)) {
        if (!entry.isSymbolicLink()) found.push({ path, isFolder: entry.isDirectory() })
      } else if (entry.isDirectory()) await visit(path)
    }
  }
  await visit(folder)
  return found
}
