import { computed, signal } from 'hono/jsx/signal'
import type { FolderLink, WorkspaceFile } from '../../server/conversation/workspace-tree'
import { envExampleNames, isEnvPath } from '../../shared/env-file'
import { api } from '../api'
import { viewedWorkspaceKey, viewedWorkspaceQuery } from './projects-store'

export type TreeFile = WorkspaceFile & { missing?: boolean }

export type Folder = {
  name: string
  path: string
  folders: Folder[]
  files: TreeFile[]
  changed: boolean
  withheld?: WorkspaceFile
}

const workspaceFiles = signal<WorkspaceFile[] | null>(null)
export const fileListError = signal('')
export const openFolders = signal<ReadonlySet<string>>(new Set())
export const changedFolderStates = signal<ReadonlyMap<string, boolean>>(new Map())
export const fileSearch = signal('')
export const revealedRow = signal<{ path: string } | null>(null)

export function splitPath(path: string) {
  const nameStart = path.lastIndexOf('/') + 1
  return { folder: path.slice(0, nameStart), name: path.slice(nameStart) }
}

export function withheldText({ withheld, folder }: Pick<WorkspaceFile, 'withheld' | 'folder'>) {
  if (withheld === 'credential') return '認証情報を含む可能性があるため表示しません'
  if (withheld === 'ignored') return 'Git の対象外のため表示しません'
  return `未登録の隠しフォルダー${folder ? '' : '内のファイル'}のため表示しません`
}

const collator = new Intl.Collator('ja', { numeric: true })

function byName(a: { path: string }, b: { path: string }) {
  const [first, second] = [splitPath(a.path).name, splitPath(b.path).name]
  return (
    Number(second.startsWith('.')) - Number(first.startsWith('.')) ||
    collator.compare(first, second)
  )
}

function mergeSingleFolders(folder: Folder): Folder {
  const [only] = folder.folders
  if (only && !only.withheld && folder.folders.length === 1 && !folder.files.length)
    return mergeSingleFolders({ ...only, name: `${folder.name}/${only.name}` })
  return {
    ...folder,
    folders: folder.folders.toSorted(byName).map(mergeSingleFolders),
    files: folder.files.toSorted(byName),
  }
}

export function editsEnvFile({ path, withheld }: Pick<WorkspaceFile, 'path' | 'withheld'>) {
  return withheld === 'credential' && isEnvPath(path)
}

export function canCreateEnvFile(path: string, files = presentFiles.value ?? []) {
  return (
    isEnvPath(path) &&
    !splitPath(path)
      .folder.split('/')
      .some((name) => name.startsWith('.')) &&
    !files.some((file) => file.path === path)
  )
}

function foldersByPath(files: WorkspaceFile[]) {
  const root: Folder = { name: '', path: '', folders: [], files: [], changed: false }
  const folders = new Map([['', root]])
  function folderAt(path: string): Folder {
    const existing = folders.get(path)
    if (existing) return existing
    const name = splitPath(path).name
    const folder: Folder = { name, path, folders: [], files: [], changed: false }
    folders.set(path, folder)
    folderAt(splitPath(path).folder.slice(0, -1)).folders.push(folder)
    return folder
  }
  for (const file of files) {
    const { folder, name } = splitPath(file.path)
    const parent = folderAt(folder.slice(0, -1))
    if (file.folder)
      parent.folders.push({
        name,
        path: file.path,
        folders: [],
        files: [],
        changed: false,
        withheld: file,
      })
    else parent.files.push(file)
    if (!file.change) continue
    for (let path = folder; path; path = splitPath(path.slice(0, -1)).folder)
      folderAt(path.slice(0, -1)).changed = true
  }
  return folders
}

function sortedTree({ folders, files }: Folder) {
  return {
    folders: folders.toSorted(byName).map(mergeSingleFolders),
    files: files.toSorted(byName),
  }
}

function folderTree(files: WorkspaceFile[]) {
  const paths = new Set(files.map(({ path }) => path))
  const folders = foldersByPath(files)
  for (const folder of folders.values()) {
    const prefix = folder.path && folder.path + '/'
    const expected = !prefix || envExampleNames.some((name) => paths.has(prefix + name))
    if (expected && canCreateEnvFile(prefix + '.env', files))
      folder.files.push({ path: prefix + '.env', missing: true })
  }
  return sortedTree(folders.get('')!)
}

export function isPresent({ change }: WorkspaceFile) {
  return change !== 'D'
}

const presentFiles = computed(() => workspaceFiles.value?.filter(isPresent) ?? null)

export const visibleRevealedRow = computed(() => {
  const row = revealedRow.value
  if (!row || row.path.endsWith('/')) return row
  return presentFiles.value?.some((file) => file.path === row.path) ? row : null
})

export const fileTree = computed(() => presentFiles.value && folderTree(presentFiles.value))

function folderRowOf(target: string, folders = fileTree.value?.folders ?? []): Folder | undefined {
  for (const folder of folders) {
    const path = folder.path + '/'
    if (path.startsWith(target + '/')) return folder
    if ((target + '/').startsWith(path))
      return folder.withheld ? folder : folderRowOf(target, folder.folders)
  }
}

export function linkedFolderPath(link: FolderLink) {
  return typeof link === 'object' && link.folder ? folderRowOf(link.folder)?.path : undefined
}

export function linkProblemText(link: FolderLink) {
  if (link === 'broken') return 'リンク先が見つかりません'
  if (link === 'outside') return 'リンク先が作業フォルダーの外にあるため表示しません'
  if (link !== 'unlisted' && !link.folder) return 'リンク先は作業フォルダー全体です'
  return 'リンク先のフォルダーは一覧にありません'
}

function isNewFile({ change }: WorkspaceFile) {
  return change === 'A' || change === 'U'
}

const maxOpenChanges = 8

export const changedFiles = computed(() =>
  (workspaceFiles.value ?? []).filter((file) => file.change),
)

export const changedTree = computed(() => sortedTree(foldersByPath(changedFiles.value).get('')!))

export function changedFilesIn(folder: Folder): WorkspaceFile[] {
  if (folder.withheld) return [folder.withheld]
  return [...folder.folders.flatMap(changedFilesIn), ...folder.files]
}

export function isChangedFolderOpen(folder: Folder) {
  const opened = changedFolderStates.value.get(folder.path)
  if (opened !== undefined || folder.withheld) return !!opened
  return (
    changedFiles.value.length <= maxOpenChanges ||
    changedFilesIn(folder).some((file) => !isNewFile(file))
  )
}

export function setChangedFolderOpen(path: string, open: boolean) {
  changedFolderStates.value = new Map(changedFolderStates.value).set(path, open)
}

export const searchWords = computed(() =>
  fileSearch.value.toLowerCase().split(/\s+/).filter(Boolean),
)

export const foundFiles = computed(() => {
  const words = searchWords.value
  if (!words.length) return []
  const includesWords = (text: string) => words.every((word) => text.toLowerCase().includes(word))
  const found = (presentFiles.value ?? []).filter(
    (file) => (!file.withheld || editsEnvFile(file)) && includesWords(file.path),
  )
  const inName = new Set(found.filter((file) => includesWords(splitPath(file.path).name)))
  return [...inName, ...found.filter((file) => !inName.has(file))]
})

export function setFileSearch(text: string) {
  fileSearch.value = text
}

export function toggleFolder(path: string) {
  const folders = new Set(openFolders.value)
  if (!folders.delete(path)) folders.add(path)
  openFolders.value = folders
}

export function openFoldersAbove(path: string) {
  const folders = new Set(openFolders.value)
  for (let end = path.indexOf('/'); end > 0; end = path.indexOf('/', end + 1))
    folders.add(path.slice(0, end))
  if (folders.size !== openFolders.value.size) openFolders.value = folders
}

export function revealRow(path: string) {
  setFileSearch('')
  openFoldersAbove(path)
  revealedRow.value = { path }
}

export async function loadWorkspaceFiles() {
  const key = viewedWorkspaceKey.peek()
  let error = ''
  let files: WorkspaceFile[] | undefined
  try {
    const response = await api.conversation['workspace-tree'].$get({
      query: viewedWorkspaceQuery(),
    })
    const data = await response.json()
    if (viewedWorkspaceKey.peek() !== key) return
    if ('files' in data) {
      workspaceFiles.value = data.files
      files = data.files
    } else error = data.error
  } catch {
    error = 'ファイルの一覧を取得できません'
  }
  if (viewedWorkspaceKey.peek() === key) fileListError.value = error
  return files
}

const listScroll = { top: 0 }

export function rememberListScroll(top: number) {
  listScroll.top = top
}

export function rememberedListScroll() {
  return listScroll.top
}

export function fileTreeState() {
  return {
    files: workspaceFiles.peek(),
    openFolders: openFolders.peek(),
    changedFolderStates: changedFolderStates.peek(),
    search: fileSearch.peek(),
    scrollTop: listScroll.top,
  }
}

export function restoreFileTree(state?: ReturnType<typeof fileTreeState>) {
  workspaceFiles.value = state?.files ?? null
  openFolders.value = state?.openFolders ?? new Set()
  changedFolderStates.value = state?.changedFolderStates ?? new Map()
  fileSearch.value = state?.search ?? ''
  fileListError.value = ''
  revealedRow.value = null
  rememberListScroll(state?.scrollTop ?? 0)
}
