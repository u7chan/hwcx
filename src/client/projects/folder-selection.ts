import { isInsideFolder, type Folder, type ShownFolder } from '../../shared/isolation'

export type Selection = 'none' | 'some' | 'all'
export type RootChoice = 'none' | 'direct' | 'all' | 'custom'

export function rootFileKey(name: string) {
  return '/' + name
}

export function rootFiles(root: Folder) {
  return [...(root.fileNames ?? []), ...(root.links ?? []).map((link) => link.name)]
}

export function foldersWithFiles(folder: Folder, edited: string): string[] {
  if (edited && isInsideFolder(folder.path, edited)) return []
  return [
    ...(folder.fileNames ? rootFiles(folder).map(rootFileKey) : folder.files ? [folder.path] : []),
    ...folder.folders.flatMap((child) => foldersWithFiles(child, edited)),
  ]
}

export function countShown(folder: Folder, shown: ReadonlySet<string>, edited: string) {
  const paths = foldersWithFiles(folder, edited)
  return { shown: paths.filter((path) => shown.has(path)).length, total: paths.length }
}

export function selectionOf(folder: Folder, shown: ReadonlySet<string>, edited: string): Selection {
  const count = countShown(folder, shown, edited)
  if (!count.shown) return 'none'
  return count.shown === count.total ? 'all' : 'some'
}

export function rootChoice(root: Folder, shown: ReadonlySet<string>, edited: string): RootChoice {
  const selection = selectionOf(root, shown, edited)
  if (selection !== 'some') return selection
  return shown.size === rootFiles(root).length &&
    rootFiles(root).every((name) => shown.has(rootFileKey(name)))
    ? 'direct'
    : 'custom'
}

export function targetShown(target: string, shown: ReadonlySet<string>, edited: string) {
  const slash = target.lastIndexOf('/')
  const key = slash < 0 ? rootFileKey(target) : target.slice(0, slash)
  return shown.has(key) && (!edited || !isInsideFolder(target, edited))
}

export function toShownFolders(
  folder: Folder,
  shown: ReadonlySet<string>,
  edited: string,
): ShownFolder[] {
  const selection = selectionOf(folder, shown, edited)
  if (selection === 'none') return []
  const wholeFolder = folder.path && selection === 'all' && !isInsideFolder(edited, folder.path)
  if (wholeFolder) return [{ path: folder.path, directOnly: false }]
  return [
    ...(folder.fileNames ?? [])
      .filter((name) => shown.has(rootFileKey(name)))
      .map((path) => ({ path, directOnly: true, file: true })),
    ...(folder.links ?? [])
      .filter(
        ({ name, target }) => shown.has(rootFileKey(name)) && targetShown(target, shown, edited),
      )
      .map(({ name: path }) => ({ path, directOnly: true, file: true })),
    ...(shown.has(folder.path) ? [{ path: folder.path, directOnly: true }] : []),
    ...folder.folders.flatMap((child) => toShownFolders(child, shown, edited)),
  ]
}
