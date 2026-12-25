import { computed, signal } from 'hono/jsx/signal'
import type { FavoritePrompt, FavoritePromptInput } from '../../shared/favorite-prompt'
import type { Project } from '../../shared/project'
import { api } from '../api'
import { projectsState, updateProjects } from './projects-store'

type FavoritePromptsDialogState = {
  projectId: string
  projectName: string
  view: 'list' | 'edit' | 'remove'
  opened: FavoritePromptInput & { id?: string }
  draft: FavoritePromptInput
  saving: boolean
  error: string
}

const emptyPrompt: FavoritePromptInput = { name: '', text: '' }

export const requestedPrompt = signal<string | null>(null)
export const favoritePromptsDialog = signal<FavoritePromptsDialogState | null>(null)
export const hasUnsavedFavoritePrompt = computed(() => {
  const dialog = favoritePromptsDialog.value
  if (!dialog || dialog.view === 'list') return false
  const { opened, draft } = dialog
  return opened.name !== draft.name || opened.text !== draft.text
})

export function requestPrompt(text: string | null) {
  requestedPrompt.value = text
}

export function appendPrompt(draft: string, text: string) {
  return [draft.trimEnd(), text].filter(Boolean).join('\n\n')
}

export function favoritePromptsOf(projectId: string | undefined) {
  const state = projectsState.value
  if (state.status !== 'ready') return []
  return state.projects.find((project) => project.id === projectId)?.favoritePrompts ?? []
}

function updateDialog(changes: Partial<FavoritePromptsDialogState>) {
  const dialog = favoritePromptsDialog.value
  if (dialog) favoritePromptsDialog.value = { ...dialog, ...changes }
}

export function openFavoritePrompts(project: Project) {
  favoritePromptsDialog.value = {
    projectId: project.id,
    projectName: project.name,
    view: 'list',
    opened: emptyPrompt,
    draft: emptyPrompt,
    saving: false,
    error: '',
  }
}

export function closeFavoritePrompts() {
  favoritePromptsDialog.value = null
}

export function openFavoritePrompt(prompt: FavoritePromptsDialogState['opened'] = emptyPrompt) {
  updateDialog({
    view: 'edit',
    opened: prompt,
    draft: { name: prompt.name, text: prompt.text },
    error: '',
  })
}

export function showFavoritePromptsView(view: FavoritePromptsDialogState['view']) {
  updateDialog({ view, error: '' })
}

export function editFavoritePrompt(changes: Partial<FavoritePromptInput>) {
  const dialog = favoritePromptsDialog.value
  if (dialog) updateDialog({ draft: { ...dialog.draft, ...changes }, error: '' })
}

async function requestChange(
  projectId: string,
  request: Promise<{ json: () => Promise<{ prompts: FavoritePrompt[] } | { error: string }> }>,
  failureMessage: string,
) {
  updateDialog({ saving: true, error: '' })
  let error = ''
  try {
    const result = await (await request).json()
    if ('error' in result) error = result.error
    else
      updateProjects((projects) =>
        projects.map((project) =>
          project.id === projectId ? { ...project, favoritePrompts: result.prompts } : project,
        ),
      )
  } catch {
    error = failureMessage
  }
  updateDialog({ saving: false, error })
  return !error
}

export async function saveFavoritePrompt() {
  const dialog = favoritePromptsDialog.value
  if (!dialog || dialog.saving) return false
  const { projectId, opened, draft: json } = dialog
  const prompts = api.projects[':projectId']['favorite-prompts']
  return requestChange(
    projectId,
    opened.id
      ? prompts[':id'].$put({ param: { projectId, id: opened.id }, json })
      : prompts.$post({ param: { projectId }, json }),
    'プロンプトを保存できませんでした',
  )
}

export async function removeFavoritePrompt() {
  const dialog = favoritePromptsDialog.value
  if (!dialog?.opened.id || dialog.saving) return false
  const { projectId, opened } = dialog
  return requestChange(
    projectId,
    api.projects[':projectId']['favorite-prompts'][':id'].$delete({
      param: { projectId, id: opened.id! },
    }),
    'プロンプトを削除できませんでした',
  )
}
