import { signal } from 'hono/jsx/signal'
import type { Project } from '../../shared/project'
import { api } from '../api'

type ProjectsState =
  { status: 'loading' } | { status: 'ready'; projects: Project[] } | { status: 'error' }

export const projectsState = signal<ProjectsState>({ status: 'loading' })

export async function loadProjects() {
  projectsState.value = { status: 'loading' }
  try {
    const response = await api.projects.$get()
    if (!response.ok) throw new Error()
    projectsState.value = { status: 'ready', projects: await response.json() }
  } catch {
    projectsState.value = { status: 'error' }
  }
}

export const currentHash = signal(location.hash)

window.addEventListener('hashchange', () => {
  currentHash.value = location.hash
})

export function agentHash(projectId: string, agentId: string) {
  return `#chat/${encodeURIComponent(projectId)}/${encodeURIComponent(agentId)}`
}

export function getSelectedAgent() {
  const hash = currentHash.value
  const state = projectsState.value
  if (!hash.startsWith('#chat/') || state.status !== 'ready') return

  for (const project of state.projects) {
    const agent = project.agents.find((item) => agentHash(project.id, item.id) === hash)
    if (agent) return agent
  }
}

export const conversationMode = signal<'GUI' | 'TUI'>('GUI')

export function setConversationMode(mode: 'GUI' | 'TUI') {
  conversationMode.value = mode
}
