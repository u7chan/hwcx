import { signal } from 'hono/jsx/signal'
import {
  isRemovableCleanupBranch,
  isRemovableCleanupWorktree,
  type CleanupFailure,
  type Project,
  type ProjectCleanupInfo,
} from '../../shared/project'
import { api } from '../api'
import { projectsState } from './projects-store'

export type CleanupTab = 'worktrees' | 'branches'

export type CleanupSummary = {
  kind: CleanupTab
  deleted: number
  failures: CleanupFailure[]
}

export type GitCleanupState = {
  projectId: string
  projectName: string
  status: 'loading' | 'ready' | 'error'
  error: string
  tab: CleanupTab
  info?: ProjectCleanupInfo
  selectedWorktrees: ReadonlySet<string>
  selectedBranches: ReadonlySet<string>
  deleting: boolean
  confirming: boolean
  summary?: CleanupSummary
}

export const gitCleanupState = signal<GitCleanupState | null>(null)

let requestSequence = 0

function updateState(update: (state: GitCleanupState) => GitCleanupState) {
  const current = gitCleanupState.value
  if (current) gitCleanupState.value = update(current)
}

async function fetchCleanup(projectId: string, sequence: number) {
  try {
    const response = await api.projects[':projectId'].cleanup.$get({ param: { projectId } })
    const data = await response.json()
    if (sequence !== requestSequence) return
    if ('error' in data) {
      updateState((state) => ({ ...state, status: 'error', error: data.error }))
      return
    }
    updateState((state) => ({ ...state, status: 'ready', error: '', info: data }))
  } catch {
    if (sequence !== requestSequence) return
    updateState((state) => ({
      ...state,
      status: 'error',
      error: 'ワークツリーとブランチを取得できませんでした',
    }))
  }
}

export function openGitCleanup(project: Project) {
  const sequence = ++requestSequence
  gitCleanupState.value = {
    projectId: project.id,
    projectName: project.name,
    status: 'loading',
    error: '',
    tab: 'worktrees',
    selectedWorktrees: new Set(),
    selectedBranches: new Set(),
    deleting: false,
    confirming: false,
  }
  void fetchCleanup(project.id, sequence)
}

export function reloadGitCleanup() {
  const current = gitCleanupState.value
  if (!current || current.deleting) return
  const sequence = ++requestSequence
  gitCleanupState.value = { ...current, status: 'loading', error: '', summary: undefined }
  void fetchCleanup(current.projectId, sequence)
}

export function closeGitCleanup() {
  requestSequence++
  gitCleanupState.value = null
}

export function setCleanupTab(tab: CleanupTab) {
  updateState((state) => ({ ...state, tab, error: '', summary: undefined }))
}

export function toggleCleanupWorktree(path: string) {
  updateState((state) => {
    const next = new Set(state.selectedWorktrees)
    if (next.has(path)) next.delete(path)
    else next.add(path)
    return { ...state, selectedWorktrees: next, summary: undefined }
  })
}

export function toggleCleanupBranch(name: string) {
  updateState((state) => {
    const next = new Set(state.selectedBranches)
    if (next.has(name)) next.delete(name)
    else next.add(name)
    return { ...state, selectedBranches: next, summary: undefined }
  })
}

export function selectCleanupWorktrees(paths: string[]) {
  updateState((state) => ({ ...state, selectedWorktrees: new Set(paths), summary: undefined }))
}

export function selectCleanupBranches(names: string[]) {
  updateState((state) => ({ ...state, selectedBranches: new Set(names), summary: undefined }))
}

export function setCleanupConfirming(confirming: boolean) {
  updateState((state) => ({ ...state, confirming, error: '' }))
}

export async function deleteSelectedCleanupItems() {
  const state = gitCleanupState.value
  if (!state || state.status !== 'ready' || !state.info || state.deleting) return false
  const kind = state.tab
  const worktrees = kind === 'worktrees' ? [...state.selectedWorktrees] : []
  const branches = kind === 'branches' ? [...state.selectedBranches] : []
  const unmerged = new Set(
    state.info.branches.filter((branch) => !branch.merged).map((branch) => branch.name),
  )
  const forceBranches = branches.filter((name) => unmerged.has(name))
  if (!worktrees.length && !branches.length) return false

  const sequence = ++requestSequence
  updateState((current) => ({ ...current, deleting: true, error: '' }))
  try {
    const response = await api.projects[':projectId'].cleanup.$post({
      param: { projectId: state.projectId },
      json: { worktrees, branches, forceBranches },
    })
    const data = await response.json()
    if (sequence !== requestSequence) return false
    if ('error' in data) {
      updateState((current) => ({ ...current, deleting: false, error: data.error }))
      return false
    }
    projectsState.value = { status: 'ready', projects: data.projects }
    const removableWorktreePaths = new Set(
      data.cleanup.worktrees.filter(isRemovableCleanupWorktree).map((tree) => tree.path),
    )
    const removableBranchNames = new Set(
      data.cleanup.branches.filter(isRemovableCleanupBranch).map((branch) => branch.name),
    )
    const deleted =
      kind === 'worktrees' ? data.deletedWorktrees.length : data.deletedBranches.length
    updateState((current) => ({
      ...current,
      status: 'ready',
      info: data.cleanup,
      deleting: false,
      error: '',
      selectedWorktrees: new Set(
        [...current.selectedWorktrees].filter(
          (path) => removableWorktreePaths.has(path) && !data.deletedWorktrees.includes(path),
        ),
      ),
      selectedBranches: new Set(
        [...current.selectedBranches].filter(
          (name) => removableBranchNames.has(name) && !data.deletedBranches.includes(name),
        ),
      ),
      summary: { kind, deleted, failures: data.failures },
    }))
    return true
  } catch {
    if (sequence !== requestSequence) return false
    updateState((current) => ({
      ...current,
      deleting: false,
      error: '通信に失敗しました。もう一度お試しください',
    }))
    return false
  }
}
