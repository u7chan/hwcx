import { constants } from 'node:fs'
import { copyFile, lstat, mkdir, readdir, readlink, symlink } from 'node:fs/promises'
import { basename, dirname } from 'node:path'
import { isInsideFolder, type Folder, type ShownFolder } from '../../shared/isolation'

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

async function listFiles(root: string) {
  const output = await Bun.$`git -C ${root} ls-files -co --exclude-standard -z`.quiet().text()
  return [...new Set(output.split('\0'))].filter((path) => path && !isWithheld(path))
}

function folderOf(path: string) {
  const folder = dirname(path)
  return folder === '.' ? '' : folder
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

async function copyEntry(from: string, to: string) {
  const entry = await lstat(from).catch(() => null)
  if (!entry?.isFile() && !entry?.isSymbolicLink()) return
  await mkdir(dirname(to), { recursive: true })
  if (entry.isSymbolicLink()) await symlink(await readlink(from), to)
  else await copyFile(from, to, constants.COPYFILE_FICLONE)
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
  for (let start = 0; start < paths.length; start += copiesAtOnce)
    await Promise.all(
      paths
        .slice(start, start + copiesAtOnce)
        .map((path) => copyEntry(root + '/' + path, destination + '/' + path)),
    )
}

export async function findWithheld(root: string, folder: string) {
  const found: string[] = []
  async function visit(directory: string) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = directory + '/' + entry.name
      if (isWithheld(entry.name)) found.push(path.slice(root.length + 1))
      else if (entry.isDirectory()) await visit(path)
    }
  }
  await visit(root + '/' + folder)
  return found
}
