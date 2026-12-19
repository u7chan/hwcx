import {
  draftFiles,
  readDraft,
  readDraftReferences,
  writeDraft,
  writeDraftReferences,
} from './drafts'
import { showMessage } from '../dialog-store'
import { computed, effect, signal, untracked } from 'hono/jsx/signal'
import type { AgentStatuses, Project, Provider, Catalog, Agent } from '../../shared/project'
import { api } from '../api'
import { openUpdateStream } from '../update-stream'
import { readStorage, writeStorage } from '../storage'

type ProjectsState =
  { status: 'loading' } | { status: 'ready'; projects: Project[] } | { status: 'error' }

export const projectsState = signal<ProjectsState>({ status: 'loading' })

export const agentIconPath =
  'M12 8V4H8M6 8h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2ZM2 14h2M20 14h2M15 13v2M9 13v2'

export const listScopes = [
  ['active', 'エージェント', agentIconPath],
  [
    'all',
    'プロジェクト',
    'M2 6a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2z',
  ],
] as const

type ListScope = (typeof listScopes)[number][0]

export const listScope = signal<ListScope>(
  listScopes.find(([value]) => value === readStorage('list-scope'))?.[0] ?? 'all',
)

export function setListScope(value: ListScope) {
  listScope.value = value
  writeStorage('list-scope', value === 'all' ? '' : value)
}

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
  if (currentHash.value === location.hash) return
  navigate(location.hash, 'GUI')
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

export const draftRestorations = signal(0)

export async function restoreDraft(
  projectId: string,
  agentId: string,
  {
    unsent,
    attachments = [],
    references = [],
  }: {
    unsent: string
    attachments?: { batch: string; name: string }[]
    references?: string[]
  },
) {
  const hash = agentHash(projectId, agentId)
  let error = ''
  const files = await Promise.all(
    attachments.map(async ({ batch, name }) => {
      try {
        const response = await api.conversation.attachments[':batch'][':name'].$get({
          param: { batch, name },
        })
        if (!response.ok) throw new Error()
        const blob = await response.blob()
        return new File([blob], name.replace(/^[1-8]-/, ''), { type: blob.type })
      } catch {
        error = '復元できなかった添付ファイルがあります'
        return null
      }
    }),
  )
  const recovered = files.filter((file) => file !== null)
  if (recovered.length) {
    try {
      const current = restoredFiles.value
      const existing = current?.hash === hash ? current.files : await draftFiles(hash)
      await saveDraftFiles(hash, [...recovered, ...existing])
    } catch {
      error = '添付ファイルの下書きを保存できませんでした'
    }
  }
  if (references.length)
    writeDraftReferences(projectId, agentId, [
      ...new Set([...references, ...readDraftReferences(projectId, agentId)]),
    ])
  const draft = readDraft(projectId, agentId)
  writeDraft(projectId, agentId, [unsent, draft].filter(Boolean).join('\n'))
  draftRestorations.value++
  return error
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

export function selectedWorkspacePath() {
  const agent = getSelectedAgent()
  const state = projectsState.value
  if (!agent || state.status !== 'ready') return ''
  const project = state.projects.find((item) => item.id === agent.projectId)
  return project?.worktrees.find((item) => item.id === agent.worktreeId)?.path ?? ''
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

export const agentStatuses = computed(() => {
  const seen = seenDoneAgentIds.value
  return Object.fromEntries(
    Object.entries(fetchedAgentStatuses.value).map(([id, status]) => [
      id,
      status.state === 'done' && seen.has(id) ? { ...status, state: 'idle' } : status,
    ]),
  )
})

export const hasWorkingAgent = computed(() =>
  Object.values(agentStatuses.value).some(({ state }) => state === 'working'),
)

export function watchAgentStatuses() {
  const visible = signal(!document.hidden)
  document.addEventListener('visibilitychange', () => {
    visible.value = !document.hidden
  })

  effect(() => {
    const statuses = fetchedAgentStatuses.value
    const openedId = selectedAgentId.value
    const seenIds = [...untracked(() => seenDoneAgentIds.value)].filter(
      (id) => statuses[id]?.state === 'done',
    )
    if (visible.value && openedId && statuses[openedId]?.state === 'done') seenIds.push(openedId)
    seenDoneAgentIds.value = new Set(seenIds)
  })

  const icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]')!
  const base = icon.href
  effect(() => {
    const states = new Set(Object.values(agentStatuses.value).map(({ state }) => state))
    if (states.has('confirm')) states.add('blocked')
    const status = ['blocked', 'done', 'working'].find((state) => states.has(state))
    const href = status ? base + '?status=' + status : base
    if (icon.href !== href) icon.href = href
  })

  openUpdateStream<AgentStatuses>(
    '/api' + api.agents.statuses.$path(),
    (statuses) => {
      fetchedAgentStatuses.value = statuses
    },
    () => {
      fetchedAgentStatuses.value = {}
    },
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
    writeDraftReferences(projectId, id, [])
    const hash = agentHash(projectId, id)
    void draftFiles(hash, []).catch(() => {})
    if (currentHash.value === hash) navigate('', 'GUI')
    projectsState.value = { status: 'ready', projects: data.projects }
    return { error: '' }
  } catch {
    return { error: '通信に失敗しました。もう一度お試しください' }
  }
}

export const restartingAgentIds = signal<ReadonlySet<string>>(new Set())

export async function restartAgent(id: string) {
  restartingAgentIds.value = new Set([...restartingAgentIds.value, id])
  try {
    const response = await api.agents[':id'].restart.$post({ param: { id } })
    if (!response.ok) showMessage((await response.json()).error)
  } catch {
    showMessage('再起動の結果を確認できません。TUIで状態を確認してください')
  }
  restartingAgentIds.value = new Set([...restartingAgentIds.value].filter((item) => item !== id))
}

export async function createAgent(
  projectId: string,
  input: {
    model: string | undefined
    effort: string | undefined
    permissionMode: Agent['permissionMode']
    skillsDisabled: Agent['skillsDisabled']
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
    navigate(agentHash(projectId, agent.id), 'GUI')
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

function updateProjects(update: (projects: Project[]) => Project[]) {
  const state = projectsState.value
  if (state.status === 'ready')
    projectsState.value = { status: 'ready', projects: update(state.projects) }
}

function inOrder<T extends { id: string }>(items: T[], ids: string[]) {
  const rank = ({ id }: T) => (ids.includes(id) ? ids.indexOf(id) : ids.length)
  return items.toSorted((a, b) => rank(a) - rank(b))
}

export async function reorderAgents(projectId: string, movedIds: string[]) {
  const state = projectsState.value
  if (state.status !== 'ready') return
  const project = state.projects.find((item) => item.id === projectId)
  if (!project) return
  const previousIds = project.agents.map((agent) => agent.id)
  const moved = movedIds.filter((id) => previousIds.includes(id))
  const ids = previousIds.map((id) => (movedIds.includes(id) ? moved.shift()! : id))
  const showInOrder = (order: string[]) =>
    updateProjects((projects) =>
      projects.map((item) =>
        item.id === projectId ? { ...item, agents: inOrder(item.agents, order) } : item,
      ),
    )
  showInOrder(ids)
  try {
    const response = await api.projects[':projectId'].agents.order.$put({
      param: { projectId },
      json: { ids },
    })
    if (response.ok) return
    showMessage((await response.json()).error)
  } catch {
    showMessage('並び順を保存できませんでした')
  }
  showInOrder(previousIds)
}

export type MoveDestination = 'top' | 'up' | 'down' | 'bottom'

function moved<T>(items: T[], item: T, destination: MoveDestination) {
  const index = items.indexOf(item)
  const target = { top: 0, up: index - 1, down: index + 1, bottom: items.length - 1 }[destination]
  return items.toSpliced(index, 1).toSpliced(target, 0, item)
}

export async function moveAgent(projectId: string, agentId: string, destination: MoveDestination) {
  const state = projectsState.value
  if (state.status !== 'ready') return
  const agents = state.projects.find((item) => item.id === projectId)?.agents ?? []
  const groups = [...Map.groupBy(agents, (agent) => agent.worktreeId).values()]
  const group = groups.find((item) => item.some((agent) => agent.id === agentId))
  if (!group) return
  const agent = group.find((item) => item.id === agentId)!
  const toEnd = destination === 'top' || destination === 'bottom'
  const hasNeighbor = destination === 'up' ? group[0] !== agent : group.at(-1) !== agent
  const movesWithinGroup = toEnd || hasNeighbor
  const movesGroup = toEnd || !hasNeighbor
  const orderedGroup = movesWithinGroup ? moved(group, agent, destination) : group
  const orderedGroups = movesGroup ? moved(groups, group, destination) : groups
  await reorderAgents(
    projectId,
    orderedGroups.flatMap((item) => (item === group ? orderedGroup : item)).map((item) => item.id),
  )
}

export async function reorderProjects(ids: string[]) {
  const state = projectsState.value
  if (state.status !== 'ready') return
  const previousIds = state.projects.map((project) => project.id)
  const showInOrder = (order: string[]) => updateProjects((projects) => inOrder(projects, order))
  showInOrder(ids)
  try {
    const response = await api.projects.order.$put({ json: { ids } })
    if (response.ok) return
    showMessage((await response.json()).error)
  } catch {
    showMessage('並び順を保存できませんでした')
  }
  showInOrder(previousIds)
}
