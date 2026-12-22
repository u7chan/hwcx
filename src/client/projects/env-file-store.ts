import { signal } from 'hono/jsx/signal'
import { type EnvEntry, type EnvFile, envKeyPattern } from '../../shared/env-file'
import { api } from '../api'
import { showMessage } from '../dialog-store'
import { loadWorkspaceFiles } from './file-tree-store'
import { viewedWorkspaceKey, viewedWorkspaceQuery } from './projects-store'

export type EnvRow = EnvEntry & {
  id: string
  shown: boolean
  draft?: string
  added?: boolean
  problem?: string
}

export type EnvEditor = Pick<EnvFile, 'version' | 'ignored'> & {
  id: string
  path: string
  rows: EnvRow[]
  status?: 'saving' | 'saved' | 'conflict'
  error?: string
}

export const envEditor = signal<EnvEditor | null>(null)
export const envLoadError = signal('')

const unsavedRows = new Map<string, EnvRow[]>()
let openedId = ''

export function isChanged({ added, draft }: EnvRow) {
  return !!added || draft !== undefined
}

function fileQuery(path: string) {
  return { ...viewedWorkspaceQuery(), path }
}

async function request<T>(
  response: Promise<{ status: number; ok: boolean; json: () => Promise<unknown> }>,
): Promise<{ data: T } | { error: string; status?: number }> {
  try {
    const { status, ok, json } = await response.then((result) => ({
      status: result.status,
      ok: result.ok,
      json: () => result.json(),
    }))
    if (status === 401) return { error: '再ログインしてください', status }
    if (ok) return { data: (await json()) as T }
    return { ...((await json()) as { error: string }), status }
  } catch {
    return { error: '通信できません。もう一度お試しください' }
  }
}

function change(id: string, changes: Partial<EnvEditor>) {
  if (changes.rows) unsavedRows.set(id, changes.rows.filter(isChanged))
  const editor = envEditor.peek()
  if (editor?.id === id) envEditor.value = { ...editor, ...changes }
}

function rowsWithDrafts(entries: EnvEntry[], unsaved: EnvRow[], creating: boolean): EnvRow[] {
  const drafts = new Map(unsaved.map((row) => [row.key, row.draft]))
  const keys = new Set(entries.map(({ key }) => key))
  return [
    ...entries.map((entry) => ({
      ...entry,
      id: entry.key,
      shown: creating,
      draft: entry.multiline ? undefined : drafts.get(entry.key),
    })),
    ...unsaved.filter((row) => row.added && !keys.has(row.key)),
  ]
}

async function readEnvFile(id: string, path: string) {
  const result = await request<EnvFile>(
    api.conversation['env-file'].$get({ query: fileQuery(path) }),
  )
  if (openedId !== id) return
  if ('error' in result) {
    envEditor.value = null
    envLoadError.value = result.error
    return
  }
  const { version, ignored, entries } = result.data
  const rows = rowsWithDrafts(entries, unsavedRows.get(id) ?? [], version === null)
  envEditor.value = { id, path, version, ignored, rows }
}

export function loadEnvFile(path: string) {
  const id = `${viewedWorkspaceKey.peek()}\n${path}`
  openedId = id
  envEditor.value = null
  envLoadError.value = ''
  return readEnvFile(id, path)
}

export function reloadAfterConflict() {
  const editor = envEditor.peek()
  if (editor) void readEnvFile(editor.id, editor.path)
}

function changeRow(rowId: string, update: (row: EnvRow) => EnvRow) {
  const editor = envEditor.peek()
  if (!editor) return
  change(editor.id, {
    rows: editor.rows.map((row) => (row.id === rowId ? update(row) : row)),
    status: editor.status === 'saved' ? undefined : editor.status,
    error: undefined,
  })
}

export function setDraft(rowId: string, text: string) {
  changeRow(rowId, (row) => {
    const visibleValue = row.shown ? row.value : undefined
    const unchanged = !row.added && text === (visibleValue ?? '')
    return { ...row, draft: unchanged ? undefined : text, problem: undefined }
  })
}

export function setKey(rowId: string, key: string) {
  changeRow(rowId, (row) => ({ ...row, key, problem: undefined }))
}

export function setProblem(rowId: string, problem: string) {
  changeRow(rowId, (row) => ({ ...row, problem }))
}

export function undoRow(rowId: string) {
  const editor = envEditor.peek()
  if (!editor) return
  if (editor.rows.some((row) => row.id === rowId && row.added))
    change(editor.id, { rows: editor.rows.filter((row) => row.id !== rowId) })
  else
    changeRow(rowId, (row) => ({
      ...row,
      draft: undefined,
      problem: undefined,
      shown: row.shown && row.value !== undefined,
    }))
}

export function addRow() {
  const editor = envEditor.peek()
  if (!editor) return
  const row = { id: crypto.randomUUID(), key: '', draft: '', shown: true, added: true }
  change(editor.id, { rows: [...editor.rows, row], status: undefined })
}

export async function toggleShown(row: EnvRow) {
  const editor = envEditor.peek()
  if (!editor) return
  if (row.shown || row.value !== undefined || isChanged(row)) {
    changeRow(row.id, (current) => ({ ...current, shown: !current.shown }))
    return
  }
  const result = await request<{ value: string }>(
    api.conversation['env-file'].value.$post({
      query: fileQuery(editor.path),
      json: { key: row.key },
    }),
  )
  if (envEditor.peek()?.id !== editor.id) return
  if ('error' in result) setProblem(row.id, result.error)
  else changeRow(row.id, (current) => ({ ...current, value: result.data.value, shown: true }))
}

function keyProblem(row: EnvRow, rows: EnvRow[]) {
  if (!envKeyPattern.test(row.key)) return '英数字と _ で入力してください。先頭に数字は使えません'
  if (rows.some((other) => other !== row && other.key === row.key))
    return '同じ名前のキーがあります'
}

export async function saveEnvFile() {
  const editor = envEditor.peek()
  if (!editor || editor.status === 'saving') return
  const { id, path, version } = editor
  const rows = editor.rows.map((row) =>
    row.added ? { ...row, problem: keyProblem(row, editor.rows) } : row,
  )
  if (rows.some((row) => row.added && row.problem)) {
    change(id, { rows })
    return
  }
  change(id, { status: 'saving', error: undefined })
  const values = rows.filter(isChanged).map(({ key, draft = '' }) => ({ key, value: draft }))
  const result = await request<EnvFile>(
    api.conversation['env-file'].$put({ query: fileQuery(path), json: { version, values } }),
  )
  if ('error' in result) {
    change(
      id,
      result.status === 409 ? { status: 'conflict' } : { status: undefined, error: result.error },
    )
    return
  }
  const { entries, ...saved } = result.data
  change(id, { ...saved, rows: rowsWithDrafts(entries, [], false), status: 'saved' })
  void loadWorkspaceFiles()
}

export async function deleteEnvFile(path: string) {
  const id = envEditor.peek()?.id
  const result = await request(api.conversation['env-file'].$delete({ query: fileQuery(path) }))
  if ('error' in result) {
    showMessage(result.error)
    return false
  }
  if (id) unsavedRows.delete(id)
  void loadWorkspaceFiles()
  return true
}
