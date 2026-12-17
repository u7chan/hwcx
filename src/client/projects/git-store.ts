import { signal, untracked } from 'hono/jsx/signal'
import { api } from '../api'
import { showMessage } from '../dialog-store'
import type { BranchSync, Worktree } from '../../shared/project'
import { watchSelfRestart } from '../settings/self-restart-store'
import { projectsState } from './projects-store'

type GitAction = 'auto' | 'fetch' | 'pull'

type GitState = {
  defaultBranch?: string
  defaultSync?: BranchSync | null
  hasRemote?: boolean
  busy?: GitAction
  error?: string
  branches?: { id: string; branch: string; sync: BranchSync | null }[]
}

export const gitStates = signal<Record<string, GitState>>({})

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
    set(state)
    if (restarting) void watchSelfRestart()
  } catch (err) {
    const error = err instanceof Error ? err.message : 'Git の状態を取得できませんでした'
    set({ ...current, busy: undefined, error })
    if (action !== 'auto') showMessage(error)
  }
}

export function watchGit() {
  const state = projectsState.value
  if (state.status !== 'ready') return
  function refresh() {
    if (document.hidden || state.status !== 'ready') return
    for (const project of state.projects) {
      if (project.agents.length) void updateGit(project.id, 'auto')
    }
  }
  untracked(refresh)
  document.addEventListener('visibilitychange', refresh)
  return () => document.removeEventListener('visibilitychange', refresh)
}
