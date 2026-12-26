import { signal } from 'hono/jsx/signal'
import type { FavoritePath, Project } from '../../shared/project'
import { api } from '../api'
import { projectsState, updateProjects } from './projects-store'

type FavoritePathsDialogState = {
  projectId: string
  projectName: string
  status: 'loading' | 'ready' | 'error'
  selected: ReadonlySet<string>
  removing: boolean
  error: string
}

export const favoritePathsDialog = signal<FavoritePathsDialogState | null>(null)

export function favoritePathsOf(projectId: string | undefined) {
  const state = projectsState.value
  if (state.status !== 'ready') return []
  return state.projects.find((project) => project.id === projectId)?.favoritePaths ?? []
}

function showFavoritePaths(projectId: string, favoritePaths: FavoritePath[]) {
  updateProjects((projects) =>
    projects.map((project) => (project.id === projectId ? { ...project, favoritePaths } : project)),
  )
}

export async function addFavoritePath(projectId: string, path: string) {
  try {
    const response = await api.projects[':projectId']['favorite-paths'].$post({
      param: { projectId },
      json: { path },
    })
    const data = await response.json()
    if ('error' in data) return data.error
    showFavoritePaths(projectId, data)
    return ''
  } catch {
    return 'お気に入りのパスに追加できませんでした'
  }
}

export async function removeFavoritePaths(projectId: string, paths: string[]) {
  try {
    const response = await api.projects[':projectId']['favorite-paths'].remove.$post({
      param: { projectId },
      json: { paths },
    })
    const data = await response.json()
    if ('error' in data) return data.error
    showFavoritePaths(projectId, data)
    return ''
  } catch {
    return 'お気に入りのパスから外せませんでした'
  }
}

function updateDialog(opened: string, changes: Partial<FavoritePathsDialogState>) {
  const dialog = favoritePathsDialog.value
  if (dialog?.projectId === opened) favoritePathsDialog.value = { ...dialog, ...changes }
}

export async function loadFavoritePaths(projectId: string) {
  updateDialog(projectId, { status: 'loading' })
  try {
    const response = await api.projects[':projectId']['favorite-paths'].$get({
      param: { projectId },
    })
    const data = await response.json()
    if ('error' in data) return updateDialog(projectId, { status: 'error' })
    showFavoritePaths(projectId, data)
    updateDialog(projectId, { status: 'ready' })
  } catch {
    updateDialog(projectId, { status: 'error' })
  }
}

export function openFavoritePaths(project: Project) {
  favoritePathsDialog.value = {
    projectId: project.id,
    projectName: project.name,
    status: 'loading',
    selected: new Set(),
    removing: false,
    error: '',
  }
  void loadFavoritePaths(project.id)
}

export function closeFavoritePaths() {
  favoritePathsDialog.value = null
}

export function selectFavoritePaths(paths: string[]) {
  const dialog = favoritePathsDialog.value
  if (dialog) favoritePathsDialog.value = { ...dialog, selected: new Set(paths), error: '' }
}

export async function removeSelectedFavoritePaths() {
  const dialog = favoritePathsDialog.value
  if (!dialog || dialog.removing) return
  updateDialog(dialog.projectId, { removing: true, error: '' })
  const error = await removeFavoritePaths(dialog.projectId, [...dialog.selected])
  const remaining = new Set(favoritePathsOf(dialog.projectId).map((item) => item.path))
  updateDialog(dialog.projectId, {
    removing: false,
    error,
    selected: new Set([...dialog.selected].filter((path) => remaining.has(path))),
  })
}
