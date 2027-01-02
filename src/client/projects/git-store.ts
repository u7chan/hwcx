import { computed, signal, untracked } from 'hono/jsx/signal'
import { api } from '../api'
import { showMessage } from '../dialog-store'
import type { BranchSync, Worktree } from '../../shared/project'
import { watchSelfRestart } from '../settings/self-restart-store'
import { projectsState } from './projects-store'

type GitAction = 'auto' | 'fetch' | 'fetchAfterRemoval' | 'pull' | 'switch'

type GitState = {
  defaultBranch?: string
  defaultSync?: BranchSync | null
  hasRemote?: boolean
  mainDirty?: boolean
  busy?: GitAction
  justPulled?: boolean
  error?: string
  branches?: { id: string; branch: string; sync: BranchSync | null }[]
}

export const gitStates = signal<Record<string, GitState>>({})

const pendingFetches = new Set<string>()

export function fetchAfterWorktreeRemoval(projectId: string) {
  if (gitStates.value[projectId]?.busy) pendingFetches.add(projectId)
  else void updateGit(projectId, 'fetchAfterRemoval')
}

export async function updateGit(projectId: string, action: GitAction, tree?: Worktree) {
  const current = gitStates.value[projectId]
  if (current?.busy) return
  function set(state: GitState) {
    gitStates.value = { ...gitStates.value, [projectId]: state }
  }
  set({ ...current, busy: action })
  try {
    const response = await api.projects[':projectId'].git.$post({
      param: { projectId },
      json: { action, worktreeId: tree?.id, branch: tree?.branch },
    })
    const result = await response.json()
    if ('error' in result) throw new Error(result.error)
    const { restarting, ...state } = result
    set({ ...state, justPulled: action === 'pull' })
    if (restarting) void watchSelfRestart()
  } catch (err) {
    const error = err instanceof Error ? err.message : 'Git の状態を取得できませんでした'
    set({ ...current, busy: undefined, justPulled: false, error })
    if (action !== 'auto' && action !== 'fetchAfterRemoval') showMessage(error)
  } finally {
    if (pendingFetches.delete(projectId)) fetchAfterWorktreeRemoval(projectId)
  }
}

export function clearPullResult(projectId: string) {
  const state = gitStates.value[projectId]
  if (state?.justPulled)
    gitStates.value = { ...gitStates.value, [projectId]: { ...state, justPulled: false } }
}

const maxConcurrentRefreshes = 2
let refreshing = false
let refreshPending = false

async function refreshInTurn(projectIds: string[]) {
  refreshing = true
  const waiting = [...projectIds]
  async function work() {
    for (let id = waiting.shift(); id; id = waiting.shift()) await updateGit(id, 'auto')
  }
  try {
    await Promise.all(Array.from({ length: maxConcurrentRefreshes }, work))
  } finally {
    refreshing = false
    if (refreshPending) {
      refreshPending = false
      refreshVisibleProjects()
    }
  }
}

const projectBranches = computed(() => {
  const state = projectsState.value
  if (state.status !== 'ready') return ''
  return state.projects
    .map(({ id, worktrees }) =>
      [id, ...worktrees.map((tree) => `${tree.id} ${tree.branch}`).sort()].join('\t'),
    )
    .sort()
    .join('\n')
})

function refreshVisibleProjects() {
  const state = projectsState.peek()
  if (document.hidden || refreshing || state.status !== 'ready') return
  const activeFirst = state.projects.toSorted((a, b) => b.agents.length - a.agents.length)
  void refreshInTurn(activeFirst.map((project) => project.id))
}

export function watchGit() {
  if (!projectBranches.value) return
  if (refreshing) refreshPending = true
  else untracked(refreshVisibleProjects)
  document.addEventListener('visibilitychange', refreshVisibleProjects)
  return () => document.removeEventListener('visibilitychange', refreshVisibleProjects)
}
