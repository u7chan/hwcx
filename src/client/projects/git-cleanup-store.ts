import { signal } from 'hono/jsx/signal'
import {
  isRemovableCleanupWorktree,
  type CleanupBranch,
  type CleanupFailure,
  type CleanupWorktree,
  type Project,
  type ProjectCleanupInfo,
} from '../../shared/project'
import { fetchAfterWorktreeRemoval } from './git-store'
import { api } from '../api'
import { projectsState } from './projects-store'

export type CleanupItem = {
  key: string
  branch?: CleanupBranch
  worktree?: CleanupWorktree
  removable: boolean
  updatedAt?: number
}

type CleanupSummary = {
  deleted: number
  failures: CleanupFailure[]
}

type GitCleanupState = {
  projectId: string
  projectName: string
  status: 'loading' | 'ready' | 'error'
  error: string
  items?: CleanupItem[]
  selectedKeys: ReadonlySet<string>
  deleting: boolean
  confirming: boolean
  summary?: CleanupSummary
}

export const gitCleanupState = signal<GitCleanupState | null>(null)

let requestSequence = 0

function displayRank({ branch, worktree, removable }: CleanupItem) {
  if (!branch) return 4
  if (branch.isDefault || worktree?.isMain) return 3
  if (!removable) return 2
  return branch.merged ? 0 : 1
}

function cleanupItems({ worktrees, branches }: ProjectCleanupInfo): CleanupItem[] {
  const checkedOut = worktrees.map((worktree) => {
    const branch = branches.find((item) => item.name === worktree.branch)
    return {
      key: worktree.path,
      branch,
      worktree,
      removable: isRemovableCleanupWorktree(worktree) && !branch?.isDefault,
      updatedAt: worktree.updatedAt,
    }
  })
  const branchOnly = branches
    .filter((branch) => !branch.checkedOut)
    .map((branch) => ({
      key: branch.name,
      branch,
      removable: !branch.isDefault,
      updatedAt: branch.updatedAt,
    }))
  return [...checkedOut, ...branchOnly].toSorted(
    (a, b) => displayRank(a) - displayRank(b) || (a.updatedAt ?? 0) - (b.updatedAt ?? 0),
  )
}

function rootFailures(failures: CleanupFailure[]) {
  const failedWorktrees = new Set(
    failures.filter((item) => item.kind === 'worktree').map((item) => item.label),
  )
  return failures.filter((item) => item.kind === 'worktree' || !failedWorktrees.has(item.target))
}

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
    updateState((state) => ({ ...state, status: 'ready', error: '', items: cleanupItems(data) }))
  } catch {
    if (sequence !== requestSequence) return
    updateState((state) => ({
      ...state,
      status: 'error',
      error: 'ブランチを取得できませんでした',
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
    selectedKeys: new Set(),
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

export function toggleCleanupItem(key: string) {
  updateState((state) => {
    const next = new Set(state.selectedKeys)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    return { ...state, selectedKeys: next, summary: undefined }
  })
}

export function selectCleanupItems(keys: string[]) {
  updateState((state) => ({ ...state, selectedKeys: new Set(keys), summary: undefined }))
}

export function setCleanupConfirming(confirming: boolean) {
  updateState((state) => ({ ...state, confirming, error: '' }))
}

export async function deleteSelectedCleanupItems() {
  const state = gitCleanupState.value
  if (!state || state.status !== 'ready' || !state.items || state.deleting) return false
  const selected = state.items.filter((item) => state.selectedKeys.has(item.key))
  if (!selected.length) return false
  const worktrees = selected.flatMap(({ worktree }) => (worktree ? [worktree.path] : []))
  const branches = selected.flatMap(({ branch }) => (branch ? [branch.name] : []))
  const forceBranches = selected.flatMap(({ branch }) =>
    branch && !branch.merged ? [branch.name] : [],
  )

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
    if (data.deletedWorktrees.length) fetchAfterWorktreeRemoval(state.projectId)
    projectsState.value = { status: 'ready', projects: data.projects }
    const deleted = selected.filter(({ branch, worktree }) =>
      branch
        ? data.deletedBranches.includes(branch.name)
        : worktree && data.deletedWorktrees.includes(worktree.path),
    ).length
    updateState((current) => ({
      ...current,
      status: 'ready',
      items: cleanupItems(data.cleanup),
      deleting: false,
      error: '',
      selectedKeys: new Set(),
      summary: { deleted, failures: rootFailures(data.failures) },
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
