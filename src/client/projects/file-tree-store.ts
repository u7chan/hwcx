import { computed, signal } from 'hono/jsx/signal'
import type { FolderLink, WorkspaceFile } from '../../server/conversation/workspace-tree'
import { envExampleNames, isEnvPath } from '../../shared/env-file'
import { api } from '../api'
import {
  browsedWorktree,
  getSelectedAgent,
  viewedWorkspaceKey,
  viewedWorkspaceQuery,
} from './projects-store'

export type TreeFile = WorkspaceFile & { missing?: boolean }

export type Folder = {
  name: string
  path: string
  folders: Folder[]
  files: TreeFile[]
  changed: boolean
  ignored?: boolean
  withheld?: WorkspaceFile
}

export type IgnoredFolderState =
  | { status: 'loading' }
  | { status: 'ready'; files: WorkspaceFile[] }
  | { status: 'error'; error: string }

const workspaceFiles = signal<WorkspaceFile[] | null>(null)
export const ignoredFolders = signal<ReadonlyMap<string, IgnoredFolderState>>(new Map())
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
  if (
    only &&
    !only.withheld &&
    !only.ignored &&
    folder.folders.length === 1 &&
    !folder.files.length
  )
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

export function isInsideIgnoredFolder(path: string, files = presentFiles.value ?? []) {
  return files.some(
    (file) => file.folder && file.ignored && !file.withheld && path.startsWith(file.path + '/'),
  )
}

export function canCreateEnvFile(path: string, files = presentFiles.value ?? []) {
  const folder = splitPath(path).folder
  return (
    isEnvPath(path) &&
    !folder.split('/').some((name) => name.startsWith('.')) &&
    !isInsideIgnoredFolder(path, files) &&
    !files.some((file) => file.path === path)
  )
}

function ignoredChildFolder(
  file: WorkspaceFile,
  loaded: ReadonlyMap<string, IgnoredFolderState>,
): Folder {
  const name = splitPath(file.path).name
  if (file.withheld)
    return { name, path: file.path, folders: [], files: [], changed: false, withheld: file }
  const folder: Folder = {
    name,
    path: file.path,
    folders: [],
    files: [],
    changed: false,
    ignored: true,
  }
  const state = loaded.get(file.path)
  if (state?.status === 'ready') {
    for (const child of state.files) {
      if (child.folder) folder.folders.push(ignoredChildFolder(child, loaded))
      else folder.files.push(child)
    }
  }
  return folder
}

function foldersByPath(
  files: WorkspaceFile[],
  loaded: ReadonlyMap<string, IgnoredFolderState> = new Map(),
) {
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
    if (file.folder) {
      parent.folders.push(
        file.withheld
          ? {
              name,
              path: file.path,
              folders: [],
              files: [],
              changed: false,
              withheld: file,
            }
          : ignoredChildFolder(file, loaded),
      )
    } else parent.files.push(file)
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

function folderTree(files: WorkspaceFile[], loaded: ReadonlyMap<string, IgnoredFolderState>) {
  const paths = new Set(files.map(({ path }) => path))
  const folders = foldersByPath(files, loaded)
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

function loadedIgnoredFiles() {
  const files: WorkspaceFile[] = []
  for (const state of ignoredFolders.value.values())
    if (state.status === 'ready') files.push(...state.files)
  return files
}

const outOfReachByPath = computed(() => {
  const known = new Map<string, boolean>()
  for (const file of [...(workspaceFiles.value ?? []), ...loadedIgnoredFiles()]) {
    const outOfReach = !!file.outOfReach
    known.set(file.folder ? file.path + '/' : file.path, outOfReach)
    for (
      let { folder } = splitPath(file.path);
      folder;
      folder = splitPath(folder.slice(0, -1)).folder
    )
      if (!outOfReach || !known.has(folder)) known.set(folder, outOfReach)
  }
  return known
})

export function isOutOfReach(path: string): boolean {
  const known = outOfReachByPath.value.get(path)
  if (known !== undefined) return known
  const { folder } = splitPath(path.replace(/\/$/, ''))
  return !!folder && isOutOfReach(folder)
}

export const showsReach = computed(() => !browsedWorktree.value && !!getSelectedAgent()?.isolation)

export const visibleRevealedRow = computed(() => {
  const row = revealedRow.value
  if (!row || row.path.endsWith('/')) return row
  const listed = presentFiles.value?.some((file) => !file.folder && file.path === row.path)
  if (listed) return row
  return loadedIgnoredFiles().some((file) => !file.folder && file.path === row.path) ? row : null
})

export const fileTree = computed(
  () => presentFiles.value && folderTree(presentFiles.value, ignoredFolders.value),
)

function folderRowOf(target: string, folders = fileTree.value?.folders ?? []): Folder | undefined {
  for (const folder of folders) {
    const path = folder.path + '/'
    if (path.startsWith(target + '/')) return folder
    if ((target + '/').startsWith(path))
      return folder.withheld || (folder.ignored && !folder.folders.length)
        ? folder
        : folderRowOf(target, folder.folders)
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
    (file) => !file.folder && (!file.withheld || editsEnvFile(file)) && includesWords(file.path),
  )
  const inName = new Set(found.filter((file) => includesWords(splitPath(file.path).name)))
  return [...inName, ...found.filter((file) => !inName.has(file))]
})

export function setFileSearch(text: string) {
  fileSearch.value = text
}

function isIgnoredFolder(path: string) {
  const top = presentFiles.value?.some(
    (file) => file.folder && file.ignored && !file.withheld && file.path === path,
  )
  if (top) return true
  for (const state of ignoredFolders.peek().values()) {
    if (
      state.status === 'ready' &&
      state.files.some(
        (file) => file.folder && file.ignored && !file.withheld && file.path === path,
      )
    )
      return true
  }
  return false
}

export async function loadIgnoredFolder(path: string, refresh = false) {
  const key = viewedWorkspaceKey.peek()
  const current = ignoredFolders.peek().get(path)
  if (!refresh || current?.status !== 'ready')
    ignoredFolders.value = new Map(ignoredFolders.peek()).set(path, { status: 'loading' })
  let next: IgnoredFolderState | null
  try {
    const response = await api.conversation['workspace-tree'].$get({
      query: { ...viewedWorkspaceQuery(), path: path + '/' },
    })
    const data = await response.json()
    if (viewedWorkspaceKey.peek() !== key) return
    if ('files' in data) next = { status: 'ready', files: data.files }
    else next = refresh && response.status === 404 ? null : { status: 'error', error: data.error }
  } catch {
    if (viewedWorkspaceKey.peek() !== key) return
    next = { status: 'error', error: 'ファイルの一覧を取得できません' }
  }
  const updated = new Map(ignoredFolders.peek())
  const childFolders =
    next?.status === 'ready'
      ? next.files
          .filter((file) => file.folder && file.ignored && !file.withheld)
          .map((file) => file.path)
      : []
  if (next) {
    updated.set(path, next)
    if (next.status === 'ready') {
      for (const existing of updated.keys()) {
        if (
          existing.startsWith(path + '/') &&
          !childFolders.some((child) => existing === child || existing.startsWith(child + '/'))
        )
          updated.delete(existing)
      }
    }
  } else updated.delete(path)
  ignoredFolders.value = updated
  if (next?.status === 'ready') {
    const opened = openFolders.peek()
    for (const child of childFolders) {
      if (!opened.has(child)) continue
      const state = updated.get(child)
      if (!state || state.status === 'error' || (refresh && state.status === 'ready'))
        void loadIgnoredFolder(child, refresh)
    }
  }
}

export function toggleFolder(path: string, ignored?: boolean) {
  const folders = new Set(openFolders.value)
  const opening = !folders.delete(path)
  if (opening) folders.add(path)
  openFolders.value = folders
  if (opening && ignored) {
    const current = ignoredFolders.peek().get(path)
    if (!current || current.status === 'error') void loadIgnoredFolder(path)
  }
}

export function openFoldersAbove(path: string) {
  const folders = new Set(openFolders.value)
  const opened: string[] = []
  for (let end = path.indexOf('/'); end > 0; end = path.indexOf('/', end + 1)) {
    const ancestor = path.slice(0, end)
    folders.add(ancestor)
    opened.push(ancestor)
  }
  if (folders.size !== openFolders.value.size) openFolders.value = folders
  for (const ancestor of opened) {
    if (isIgnoredFolder(ancestor) && !ignoredFolders.peek().has(ancestor))
      void loadIgnoredFolder(ancestor)
  }
}

export function revealRow(path: string) {
  setFileSearch('')
  openFoldersAbove(path)
  revealedRow.value = { path }
}

let latestFilesRequest = 0
let latestFilesLoad:
  { key: string | undefined; files: Promise<WorkspaceFile[] | undefined> } | undefined

function latestFilesFor(key: string | undefined) {
  return latestFilesLoad?.key === key ? latestFilesLoad?.files : undefined
}

export function loadWorkspaceFiles() {
  const key = viewedWorkspaceKey.peek()
  const files = fetchWorkspaceFiles(key, ++latestFilesRequest)
  latestFilesLoad = { key, files }
  return files
}

async function fetchWorkspaceFiles(key: string | undefined, request: number) {
  let error = ''
  let files: WorkspaceFile[] | undefined
  try {
    const response = await api.conversation['workspace-tree'].$get({
      query: viewedWorkspaceQuery(),
    })
    const data = await response.json()
    if (viewedWorkspaceKey.peek() !== key) return
    if (request !== latestFilesRequest) return latestFilesFor(key)
    if ('files' in data) {
      workspaceFiles.value = data.files
      files = data.files
      const opened = openFolders.peek()
      const openTopIgnored = data.files.filter(
        (file) => file.folder && file.ignored && !file.withheld && opened.has(file.path),
      )
      const kept = new Map<string, IgnoredFolderState>()
      for (const [path, state] of ignoredFolders.peek()) {
        if (
          opened.has(path) &&
          openTopIgnored.some((file) => path === file.path || path.startsWith(file.path + '/'))
        )
          kept.set(path, state)
      }
      ignoredFolders.value = kept
      for (const file of openTopIgnored) void loadIgnoredFolder(file.path, true)
    } else error = data.error
  } catch {
    error = 'ファイルの一覧を取得できません'
  }
  if (viewedWorkspaceKey.peek() !== key) return
  if (request !== latestFilesRequest) return latestFilesFor(key)
  fileListError.value = error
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
  const loaded = new Map(
    Array.from(ignoredFolders.peek()).filter(([, state]) => state.status !== 'loading'),
  )
  return {
    files: workspaceFiles.peek(),
    ignoredFolders: loaded,
    openFolders: openFolders.peek(),
    changedFolderStates: changedFolderStates.peek(),
    search: fileSearch.peek(),
    scrollTop: listScroll.top,
  }
}

export function restoreFileTree(state?: ReturnType<typeof fileTreeState>) {
  workspaceFiles.value = state?.files ?? null
  ignoredFolders.value = state?.ignoredFolders ?? new Map()
  openFolders.value = state?.openFolders ?? new Set()
  changedFolderStates.value = state?.changedFolderStates ?? new Map()
  fileSearch.value = state?.search ?? ''
  fileListError.value = ''
  revealedRow.value = null
  rememberListScroll(state?.scrollTop ?? 0)
}
