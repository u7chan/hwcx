import { draftFiles, writeDraft } from './drafts'
import { showMessage } from '../dialog-store'
import { computed, effect, signal, untracked } from 'hono/jsx/signal'
import type { AgentStatuses, Project, Provider, Catalog } from '../../shared/project'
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

export const restoredFiles = signal<{ hash: string; files: File[]; error?: string } | null>(null)

export function watchDraftFiles() {
  const hash = currentHash.value
  restoredFiles.value = null
  if (!hash.startsWith('#chat/')) return
  let active = true
  void draftFiles(hash).then(
    (files) => {
      if (active) restoredFiles.value = { hash, files }
    },
    () => {
      if (active)
        restoredFiles.value = { hash, files: [], error: '添付ファイルを復元できませんでした' }
    },
  )
  return () => {
    active = false
  }
}

export async function saveDraftFiles(hash: string, files: File[]) {
  if (currentHash.value === hash) restoredFiles.value = { hash, files }
  await draftFiles(hash, files)
}

export function getSelectedAgent() {
  const hash = currentHash.value
  const state = projectsState.value
  if (!hash.startsWith('#chat/') || state.status !== 'ready') return

  for (const project of state.projects) {
    const agent = project.agents.find((item) => agentHash(project.id, item.id) === hash)
    if (agent) return { ...agent, projectId: project.id }
  }
}

export const selectedAgentId = computed(() => getSelectedAgent()?.id)

export async function renameAgent(projectId: string, agentId: string, name: string) {
  const failure = '名前を保存できませんでした'
  try {
    const response = await api.projects[':projectId'].agents[':agentId'].$patch({
      param: { projectId, agentId },
      json: { name },
    })
    const data = await response.json()
    if ('error' in data) return data.error
    const state = projectsState.value
    if (state.status === 'ready')
      projectsState.value = {
        status: 'ready',
        projects: state.projects.map((project) =>
          project.id !== projectId
            ? project
            : {
                ...project,
                agents: project.agents.map((agent) =>
                  agent.id === agentId ? { ...agent, name: data.name } : agent,
                ),
              },
        ),
      }
    return ''
  } catch {
    return failure
  }
}

export const conversationMode = signal<'GUI' | 'TUI'>('GUI')

export function setConversationMode(mode: 'GUI' | 'TUI') {
  conversationMode.value = mode
}

function navigate(hash: string, mode: 'GUI' | 'TUI') {
  location.hash = hash
  currentHash.value = location.hash
  conversationMode.value = mode
}

const fetchedAgentStatuses = signal<AgentStatuses>({})
const seenDoneAgentIds = signal<ReadonlySet<string>>(new Set())
const tuiConfirmationAgentIds = signal<ReadonlySet<string>>(new Set())

export const agentStatuses = computed(() => {
  const seen = seenDoneAgentIds.value
  const tuiConfirmationIds = tuiConfirmationAgentIds.value
  return Object.fromEntries(
    [...new Set([...Object.keys(fetchedAgentStatuses.value), ...tuiConfirmationIds])].map((id) => [
      id,
      tuiConfirmationIds.has(id)
        ? { status: 'confirm' }
        : fetchedAgentStatuses.value[id]?.status === 'done' && seen.has(id)
          ? { ...fetchedAgentStatuses.value[id], status: 'idle' }
          : fetchedAgentStatuses.value[id],
    ]),
  )
})

export function setTuiConfirmation(id: string, required: boolean) {
  const current = tuiConfirmationAgentIds.value
  if (current.has(id) === required) return
  const next = new Set(current)
  if (required) next.add(id)
  else next.delete(id)
  tuiConfirmationAgentIds.value = next
}

export function watchAgentStatuses(sidebar: Element) {
  effect(() => {
    const statuses = fetchedAgentStatuses.value
    const openedId = selectedAgentId.value
    const seenIds = [...untracked(() => seenDoneAgentIds.value)].filter(
      (id) => statuses[id]?.status === 'done',
    )
    if (openedId && statuses[openedId]?.status === 'done') seenIds.push(openedId)
    seenDoneAgentIds.value = new Set(seenIds)
  })

  let visible = false
  let stream: EventSource | undefined

  function updateConnection() {
    if (!visible || document.hidden) {
      stream?.close()
      stream = undefined
      return
    }
    if (stream) return
    const connection = new EventSource('/api' + api.agents.statuses.$path())
    stream = connection
    connection.onmessage = ({ data }) => {
      try {
        const value: unknown = JSON.parse(data)
        if (isAgentStatuses(value)) fetchedAgentStatuses.value = value
      } catch {
        return
      }
    }
  }

  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting
    updateConnection()
  }).observe(sidebar)
  document.addEventListener('visibilitychange', updateConnection)
}

function isAgentStatuses(value: unknown): value is AgentStatuses {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.values(value).every(
      (entry) =>
        typeof entry === 'object' &&
        entry !== null &&
        'status' in entry &&
        (typeof entry.status === 'string' || entry.status === null),
    )
  )
}

export async function closeAgent(
  projectId: string,
  id: string,
  confirmed?: string,
  deleteWorktree?: string,
) {
  try {
    const response = await api.agents[':id'].close.$post({
      param: { id },
      json: { confirmed, deleteWorktree },
    })
    const data = await response.json()
    if ('warning' in data) return { warning: data.warning, error: '' }
    if ('error' in data) return { error: data.error }
    writeDraft(projectId, id, '')
    const hash = agentHash(projectId, id)
    void draftFiles(hash, []).catch(() => {})
    if (currentHash.value === hash) navigate('', 'GUI')
    projectsState.value = { status: 'ready', projects: data.projects }
    return { error: '' }
  } catch {
    return { error: '通信に失敗しました。もう一度お試しください' }
  }
}

export async function createAgent(
  projectId: string,
  input: {
    model: string | undefined
    effort: string | undefined
    name: string
    provider: Provider
    worktreeId: string
  },
) {
  try {
    const response = await api.projects[':projectId'].agents.$post({
      param: { projectId },
      json: input,
    })
    const agent = await response.json()
    if ('error' in agent) return agent.error
    if (input.worktreeId === 'new') await loadProjects()
    const state = projectsState.value
    if (input.worktreeId !== 'new' && state.status === 'ready') {
      projectsState.value = {
        status: 'ready',
        projects: state.projects.map((project) =>
          project.id === projectId ? { ...project, agents: [...project.agents, agent] } : project,
        ),
      }
    }
    navigate(agentHash(projectId, agent.id), 'TUI')
    return ''
  } catch {
    return 'エージェントを作成できませんでした'
  }
}

export const catalog = signal<Catalog | null | undefined>(undefined)
export async function loadModels() {
  catalog.value = undefined
  try {
    const response = await api.models.$get()
    if (!response.ok) throw new Error()
    catalog.value = await response.json()
  } catch {
    catalog.value = null
  }
}

export async function loadDirectory(path: string) {
  try {
    const result = await api.directories.$get({ query: { path } })
    if (result.ok) return await result.json()
  } catch {
    return
  }
}

export async function registerProject(path: string, url?: string, initialize = false) {
  try {
    const response = url
      ? await api.projects.clone.$post({ json: { path, url } })
      : initialize
        ? await api.projects.init.$post({ json: { path } })
        : await api.projects.$post({ json: { path } })
    if (!response.ok) return (await response.json()).error
    projectsState.value = { status: 'ready', projects: await response.json() }
    return ''
  } catch {
    return 'プロジェクトを登録できませんでした'
  }
}

export async function unregisterProject(projectId: string) {
  try {
    const response = await api.projects[':projectId'].$delete({ param: { projectId } })
    if (!response.ok) return (await response.json()).error
    const projects = await response.json()
    if (currentHash.value.startsWith(agentHash(projectId, ''))) navigate('', 'GUI')
    projectsState.value = { status: 'ready', projects }
    return ''
  } catch {
    return 'プロジェクトの登録を解除できませんでした'
  }
}

export async function reorderProjects(ids: string[]) {
  const state = projectsState.value
  if (state.status !== 'ready') return
  projectsState.value = {
    status: 'ready',
    projects: ids.flatMap((id) => state.projects.filter((project) => project.id === id)),
  }
  try {
    const response = await api.projects.order.$put({ json: { ids } })
    if (response.ok) return
    showMessage((await response.json()).error)
  } catch {
    showMessage('並び順を保存できませんでした')
  }
  projectsState.value = state
}
