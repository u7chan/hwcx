import { computed, signal } from 'hono/jsx/signal'
import type { EnvironmentFolder, EnvironmentVariable } from '../../shared/environment'
import type { Project } from '../../shared/project'
import { api } from '../api'

type Draft = Pick<EnvironmentVariable, 'folder' | 'key' | 'secret'> & { value: string }

export type EnvironmentView = 'list' | 'edit' | 'folder' | 'remove'

type EnvironmentDialogState = {
  project?: Pick<Project, 'id' | 'name'>
  view: EnvironmentView
  editing?: EnvironmentVariable
  initial: Draft
  draft: Draft
  folders: EnvironmentFolder[]
  saving: boolean
  error: string
}

const emptyDraft: Draft = { folder: '', key: '', secret: true, value: '' }

export const environmentVariables = signal<EnvironmentVariable[] | null>(null)
export const environmentLoadError = signal('')
export const environmentDialog = signal<EnvironmentDialogState | null>(null)

export const globalVariables = computed(
  () => environmentVariables.value?.filter(({ projectId }) => projectId === undefined) ?? null,
)

export const hasUnsavedVariable = computed(() => {
  const dialog = environmentDialog.value
  if (!dialog || dialog.view === 'list') return false
  const { initial, draft } = dialog
  return (['folder', 'key', 'secret', 'value'] as const).some(
    (name) => initial[name] !== draft[name],
  )
})

function updateDialog(changes: Partial<EnvironmentDialogState>) {
  const dialog = environmentDialog.value
  if (dialog) environmentDialog.value = { ...dialog, ...changes }
}

export async function loadEnvironment() {
  environmentLoadError.value = ''
  try {
    const response = await api.environment.$get()
    environmentVariables.value = (await response.json()).variables
  } catch {
    environmentLoadError.value = '環境変数を取得できませんでした'
  }
}

async function loadFolders(projectId: string) {
  try {
    const response = await api.projects[':projectId']['environment-folders'].$get({
      param: { projectId },
    })
    const data = await response.json()
    if ('folders' in data && environmentDialog.value?.project?.id === projectId)
      updateDialog({ folders: data.folders })
  } catch {}
}

function openDialog(state: Partial<EnvironmentDialogState>) {
  environmentDialog.value = {
    view: 'list',
    initial: emptyDraft,
    draft: emptyDraft,
    folders: [],
    saving: false,
    error: '',
    ...state,
  }
}

export function openProjectEnvironment({ id, name }: Project) {
  openDialog({ project: { id, name } })
  void loadEnvironment()
  void loadFolders(id)
}

export function openGlobalVariable(editing?: EnvironmentVariable) {
  openDialog({})
  editVariable(editing)
}

export function closeEnvironmentDialog() {
  environmentDialog.value = null
}

export function editVariable(editing?: EnvironmentVariable) {
  const initial = editing
    ? {
        folder: editing.folder,
        key: editing.key,
        secret: editing.secret,
        value: editing.value ?? '',
      }
    : emptyDraft
  updateDialog({ view: 'edit', editing, initial, draft: initial, error: '' })
}

export function overrideVariable({ key, secret }: EnvironmentVariable) {
  const initial = { ...emptyDraft, key, secret }
  updateDialog({ view: 'edit', editing: undefined, initial, draft: initial, error: '' })
}

export function showEnvironmentView(view: EnvironmentView) {
  updateDialog({ view, error: '' })
}

export function changeDraft(changes: Partial<Draft>) {
  const dialog = environmentDialog.value
  if (dialog) updateDialog({ draft: { ...dialog.draft, ...changes }, error: '' })
}

async function requestChange(
  request: Promise<{
    json: () => Promise<{ variables: EnvironmentVariable[] } | { error: string }>
  }>,
  failureMessage: string,
) {
  updateDialog({ saving: true, error: '' })
  let error = ''
  try {
    const result = await (await request).json()
    if ('error' in result) error = result.error
    else environmentVariables.value = result.variables
  } catch {
    error = failureMessage
  }
  updateDialog({ saving: false, error })
  return !error
}

export async function saveVariable() {
  const dialog = environmentDialog.value
  if (!dialog || dialog.saving) return false
  const { project, editing, draft } = dialog
  const { folder, key, secret, value } = draft
  return requestChange(
    editing
      ? api.environment[':id'].$put({ param: { id: editing.id }, json: { folder, key, value } })
      : api.environment.$post({ json: { projectId: project?.id, folder, key, secret, value } }),
    '環境変数を保存できませんでした',
  )
}

export async function removeVariable() {
  const dialog = environmentDialog.value
  if (!dialog?.editing || dialog.saving) return false
  return requestChange(
    api.environment[':id'].$delete({ param: { id: dialog.editing.id } }),
    '環境変数を削除できませんでした',
  )
}
