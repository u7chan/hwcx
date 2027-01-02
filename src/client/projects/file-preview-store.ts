import { computed, signal } from 'hono/jsx/signal'
import type { CommitFile } from '../../server/conversation/commits'
import type { LinkedFile } from '../../server/conversation/linked-files'
import type { WorkspaceFile } from '../../server/conversation/workspace-tree'
import { maxTextPreviewBytes } from '../../shared/previews'
import { api } from '../api'
import { decodeText } from './decode-text'
import { type DiffLine, highlightDiff, parseDiff } from './diff'
import { loadEnvFile } from './env-file-store'
import {
  editsEnvFile,
  fileTreeState,
  isInsideIgnoredFolder,
  loadWorkspaceFiles,
  openFoldersAbove,
  restoreFileTree,
  revealedRow,
  revealRow,
  setFileSearch,
} from './file-tree-store'
import { lineRange } from './markdown-link'
import { working } from './history-store'
import {
  browsedWorktree,
  selectedAgentId,
  viewedFileQuery,
  viewedWorkspaceKey,
  viewedWorkspaceQuery,
  type WorktreeRef,
} from './projects-store'

export type PreviewFile = Pick<WorkspaceFile, 'path' | 'change' | 'withheld'> & {
  view: LinkedFile['view'] | 'image'
  anchor?: string
}

export type FilePreviewState = PreviewFile & {
  url?: string
  text?: string
  size?: number
  encoding?: string
  error?: string
}

export const filePreview = signal<FilePreviewState | null>(null)

export const diffShown = signal(false)

export function setDiffShown(shown: boolean) {
  diffShown.value = shown
}

export const previewBesideChat = signal(false)

export function setPreviewBesideChat(beside: boolean) {
  previewBesideChat.value = beside
}

export const treeBesidePreview = signal(false)

export function setTreeBesidePreview(beside: boolean) {
  treeBesidePreview.value = beside
}

export function canSplitDiff({ change }: PreviewFile) {
  return previewBesideChat.value && diffShown.value && change !== 'D'
}

export const fileDiff = signal<{ lines?: DiffLine[]; error?: string } | null>(null)

export function hasDiff({ change, view }: PreviewFile) {
  if (change === 'D') return true
  return (change === 'M' || change === '!') && (view === 'text' || view === 'page')
}

export const filePreviewShown = signal(false)

export const fileListShown = signal(false)

export const previewRestored = signal(false)

export function filePreviewKind(path: string): PreviewFile['view'] {
  if (/\.html?$/i.test(path)) return 'page'
  if (/\.pdf$/i.test(path)) return 'pdf'
  if (/\.(?:wav|mp3|mpeg)$/i.test(path)) return 'audio'
  return /\.(?:png|jpe?g|webp|gif)$/i.test(path) ? 'image' : 'text'
}

type RememberedPreview = {
  file: PreviewFile
  raw: boolean
  diff: boolean
}

function previewFileOf({ path, view, change, withheld }: PreviewFile): PreviewFile {
  return { path, view, change, withheld }
}

let rememberedListPreview: RememberedPreview | null = null

export function showFileList() {
  rememberedListPreview = null
  clearCommitPreview()
  previewRestored.value = false
  fileListShown.value = true
  filePreviewShown.value = true
  filePreview.value = null
}

function openFileList() {
  revealedRow.value = null
  setFileSearch('')
  showFileList()
  void loadWorkspaceFiles()
}

async function reopenListPreview({ file, raw, diff }: RememberedPreview) {
  previewRestored.value = false
  fileListShown.value = true
  setRawPreview(raw)
  setDiffShown(diff && hasDiff(file))
  void loadFilePreview(file)
  filePreviewShown.value = true
  const files = await loadWorkspaceFiles()
  if (!files || !filePreviewShown.peek()) return
  const current = filePreview.peek()
  if (!current || current.path !== file.path) return
  const latest = files.find((item) => !item.folder && item.path === file.path)
  if (!latest && (editsEnvFile(current) || isInsideIgnoredFolder(current.path, files))) return
  if (current.change === latest?.change && current.withheld === latest?.withheld) return
  const updated = {
    ...previewFileOf(current),
    change: latest?.change,
    withheld: latest?.withheld,
  }
  if (updated.change === 'D') setDiffShown(true)
  else if (!hasDiff(updated)) setDiffShown(false)
  void loadFilePreview(updated)
}

export function openFiles() {
  if (!filePreviewShown.peek() && rememberedListPreview) {
    void reopenListPreview(rememberedListPreview)
    return
  }
  openFileList()
}

export function openAgentFiles() {
  leaveBrowsedWorktree()
  openFiles()
}

export function refreshFileListAfterWork() {
  if (!working.value && fileListShown.peek()) void loadWorkspaceFiles()
}

export const rawPreview = signal(false)

export function hasRawView(path: string) {
  return /\.(?:csv|md|html?)$/i.test(path)
}

export function rawSwitchInBar({ path, change, withheld }: PreviewFile) {
  return previewBesideChat.value && change !== 'D' && !withheld && hasRawView(path)
}

export function setRawPreview(raw: boolean) {
  rawPreview.value = raw
}

export function fileUrl(path: string) {
  return '/api' + api.conversation['workspace-files'].$path({ query: viewedFileQuery(path) })
}

export function agentFileUrl(path: string) {
  const query = { agentId: selectedAgentId.peek()!, path }
  return '/api' + api.conversation['workspace-files'].$path({ query })
}

export function folderZipUrl(path: string) {
  return '/api' + api.conversation['workspace-folders'].$path({ query: viewedFileQuery(path) })
}

async function loadPage(path: string) {
  const response = await api.conversation.previews.$post({
    query: viewedWorkspaceQuery(),
    json: { path },
  })
  return response.json()
}

async function loadText(path: string) {
  const response = await api.conversation['workspace-files'].$get({ query: viewedFileQuery(path) })
  if (Number(response.status) === 401) return (await response.json()) as { error: string }
  if (!response.ok) return { error: 'ファイルが見つかりません' }
  const size = Number(response.headers.get('Content-Length'))
  if (size > maxTextPreviewBytes) {
    void response.body?.cancel()
    return { size, error: '1MBを超えるため、中身の文字は表示できません' }
  }
  const decoded = decodeText(await response.arrayBuffer())
  if (decoded.text.includes('\0')) return { size, error: 'この形式のファイルは表示できません' }
  return { ...decoded, size }
}

async function loadPageWithSource(path: string) {
  const [source, page] = await Promise.all([loadText(path), loadPage(path)])
  return { ...source, ...page }
}

async function loadImage(path: string) {
  const query = new URLSearchParams({ ...viewedFileQuery(path), loadedAt: String(Date.now()) })
  return { url: `/api/conversation/workspace-images?${query}` }
}

async function loadAudio(path: string) {
  return { url: `${fileUrl(path)}&loadedAt=${Date.now()}` }
}

async function loadDiff(path: string) {
  const loading = {}
  fileDiff.value = loading
  let result: typeof fileDiff.value
  try {
    const response = await api.conversation['workspace-diff'].$get({ query: viewedFileQuery(path) })
    if (response.ok)
      result = {
        lines: highlightDiff(parseDiff(decodeText(await response.arrayBuffer()).text), path),
      }
    else result = (await response.json()) as { error: string }
  } catch {
    result = { error: '差分を取得できません。もう一度お試しください' }
  }
  if (fileDiff.value === loading) fileDiff.value = result
}

export type CommitFileStats = CommitFile & { added: number; removed: number }

export type CommitPreviewState = {
  hash: string
  fullHash?: string
  committedAtMs?: number
  author?: string
  subject?: string
  files?: CommitFileStats[]
  lines?: DiffLine[]
  error?: string
}

function countLines(lines: DiffLine[], kind: DiffLine['kind']) {
  return lines.filter((line) => line.kind === kind).length
}

export const commitPreview = signal<CommitPreviewState | null>(null)

const maxConcurrentCommitDiffs = 4
let commitRequests = new AbortController()

function abortCommitRequests() {
  commitRequests.abort()
  commitRequests = new AbortController()
  return commitRequests.signal
}

function clearCommitPreview() {
  abortCommitRequests()
  commitPreview.value = null
}

async function commitFileLines(
  hash: string,
  { path }: CommitFile,
  signal: AbortSignal,
): Promise<DiffLine[]> {
  const header: DiffLine = { kind: 'file', text: path }
  const note = (text: string): DiffLine[] => [header, { kind: 'note', text }]
  try {
    const response = await api.conversation['commit-diff'].$get(
      { query: { ...viewedFileQuery(path), hash } },
      { init: { signal } },
    )
    if (!response.ok) return note(((await response.json()) as { error: string }).error)
    const lines = parseDiff(decodeText(await response.arrayBuffer()).text)
    if (!lines.length) return note('表示できる差分はありません')
    return [header, ...highlightDiff(lines, path)]
  } catch {
    return note('差分を取得できません。もう一度お試しください')
  }
}

async function commitLinesByFile(hash: string, files: CommitFile[], signal: AbortSignal) {
  const lines: DiffLine[][] = []
  let nextIndex = 0
  async function loadRemaining() {
    while (nextIndex < files.length && !signal.aborted) {
      const index = nextIndex++
      lines[index] = await commitFileLines(hash, files[index]!, signal)
    }
  }
  await Promise.all(Array.from({ length: maxConcurrentCommitDiffs }, loadRemaining))
  signal.throwIfAborted()
  return lines
}

async function loadCommit(
  hash: string,
  signal: AbortSignal,
): Promise<Omit<CommitPreviewState, 'hash'>> {
  try {
    const response = await api.conversation.commits.$get(
      { query: { ...viewedWorkspaceQuery(), hash } },
      { init: { signal } },
    )
    if (!response.ok) return (await response.json()) as { error: string }
    const summary = (await response.json()) as {
      hash: string
      committedAtMs: number
      author: string
      subject: string
      files: CommitFile[]
    }
    const lines = await commitLinesByFile(hash, summary.files, signal)
    return {
      fullHash: summary.hash,
      committedAtMs: summary.committedAtMs,
      author: summary.author,
      subject: summary.subject,
      files: summary.files.map((file, i) => ({
        ...file,
        added: countLines(lines[i]!, 'added'),
        removed: countLines(lines[i]!, 'removed'),
      })),
      lines: lines.flat(),
    }
  } catch {
    return { error: 'コミットを読み込めません。もう一度お試しください' }
  }
}

async function loadCommitPreview(hash: string) {
  const signal = abortCommitRequests()
  const opening = { hash }
  commitPreview.value = opening
  const result = await loadCommit(hash, signal)
  if (commitPreview.value === opening) commitPreview.value = { hash, ...result }
}

export function openCommitPreview(hash: string) {
  leaveBrowsedWorktree()
  fileListShown.value = false
  filePreview.value = null
  setRawPreview(false)
  setDiffShown(false)
  previewRestored.value = false
  const loading = loadCommitPreview(hash)
  filePreviewShown.value = true
  return loading
}

export function openFilePreview(file: PreviewFile, showsDiff = false) {
  if (!filePreviewShown.peek()) fileListShown.value = false
  setRawPreview(hasRawView(file.path) && !!lineRange(file.anchor))
  setDiffShown(showsDiff && hasDiff(file))
  previewRestored.value = false
  const loading = loadFilePreview(file)
  filePreviewShown.value = true
  return loading
}

export function openAgentFilePreview(file: PreviewFile) {
  leaveBrowsedWorktree()
  return openFilePreview(file)
}

export function openMessageFile(file: PreviewFile) {
  leaveBrowsedWorktree()
  openFileList()
  void openFilePreview(file)
  revealRow(file.path)
}

export function openLinkedFile(file: PreviewFile) {
  if (fileListShown.peek() && previewBesideChat.peek() && treeBesidePreview.peek())
    openFoldersAbove(file.path)
  return openFilePreview(file)
}

export async function loadFilePreview({ path, view, change, withheld, anchor }: PreviewFile) {
  revealedRow.value = null
  const opening = { path, view, change, withheld, anchor }
  clearCommitPreview()
  filePreview.value = opening
  if (hasDiff(opening)) void loadDiff(path)
  if (editsEnvFile(opening)) void loadEnvFile(path)
  if (change === 'D' || withheld) return
  let result: Omit<FilePreviewState, keyof PreviewFile>
  try {
    const load =
      view === 'page'
        ? loadPageWithSource
        : view === 'image'
          ? loadImage
          : view === 'audio'
            ? loadAudio
            : loadText
    result = await load(path)
  } catch {
    result = { error: 'ファイルを開けません。もう一度お試しください' }
  }
  if (filePreview.value === opening) filePreview.value = { ...opening, ...result }
}

function rememberListPreview() {
  if (!fileListShown.peek()) return
  const preview = filePreview.peek()
  rememberedListPreview = preview
    ? {
        file: previewFileOf(preview),
        raw: rawPreview.peek(),
        diff: diffShown.peek(),
      }
    : null
}

export async function closeFilePreview(slideOut?: Promise<unknown>) {
  rememberListPreview()
  filePreviewShown.value = false
  await slideOut
  if (filePreviewShown.value) return
  filePreview.value = null
  clearCommitPreview()
  fileListShown.value = false
  leaveBrowsedWorktree()
}

export function leaveBrowsedWorktree() {
  if (!browsedWorktree.peek()) return
  rememberListPreview()
  filePreviewShown.value = false
  browsedWorktree.value = null
  switchFilePreviewWithWorkspace()
}

export function returnToAgentPreview() {
  const agentId = selectedAgentId.peek()
  if (!browsedWorktree.peek() || !agentId || !previewStates.get(agentId)?.shown) return false
  leaveBrowsedWorktree()
  return true
}

const agentIdBesidePreview = signal<string | undefined>(undefined)

export function leaveBrowsedWorktreeOnAgentSwitch() {
  const agentId = selectedAgentId.value
  if (agentId === agentIdBesidePreview.peek()) return
  agentIdBesidePreview.value = agentId
  leaveBrowsedWorktree()
}

function previewState() {
  return {
    tree: fileTreeState(),
    shown: filePreviewShown.peek(),
    listShown: fileListShown.peek(),
    file: filePreview.peek(),
    commit: commitPreview.peek()?.hash,
    raw: rawPreview.peek(),
    diff: diffShown.peek(),
    rememberedListPreview,
  }
}

const previewStates = new Map<string, ReturnType<typeof previewState>>()
const shownWorkspaceKey = signal<string | undefined>(undefined)

export const previewMatchesWorkspace = computed(
  () =>
    shownWorkspaceKey.value === viewedWorkspaceKey.value &&
    (!browsedWorktree.value || agentIdBesidePreview.value === selectedAgentId.value),
)

export const filePreviewOpen = computed(
  () => previewMatchesWorkspace.value && filePreviewShown.value,
)

export function switchFilePreviewWithWorkspace() {
  const key = viewedWorkspaceKey.value
  const previousKey = shownWorkspaceKey.peek()
  if (key === previousKey) return
  if (previousKey) previewStates.set(previousKey, previewState())
  shownWorkspaceKey.value = key
  const state = key ? previewStates.get(key) : undefined
  const shown = !!state?.shown
  previewRestored.value = shown
  rememberedListPreview = state?.rememberedListPreview ?? null
  restoreFileTree(state?.tree)
  filePreviewShown.value = shown
  fileListShown.value = shown && state.listShown
  filePreview.value = null
  clearCommitPreview()
  setRawPreview(shown && state.raw)
  setDiffShown(shown && state.diff)
  if (shown && state.listShown) void loadWorkspaceFiles()
  if (shown && state.file) void loadFilePreview(state.file)
  if (shown && state.commit) void loadCommitPreview(state.commit)
}

export function openWorktreeFiles(worktree: WorktreeRef) {
  agentIdBesidePreview.value = selectedAgentId.peek()
  browsedWorktree.value = worktree
  switchFilePreviewWithWorkspace()
  openFiles()
}
