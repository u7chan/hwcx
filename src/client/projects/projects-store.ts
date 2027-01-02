import { readStorage, writeStorage } from '../storage'
import { setConversationMode, chatHash, currentHash, navigate } from './navigation-store'
import { draftFiles, writeDraft, writeDraftReferences } from './drafts'
import { showMessage } from '../dialog-store'
import { computed, signal } from 'hono/jsx/signal'
import {
  agentHash,
  type Agent,
  type AgentSettings,
  type AgentStatuses,
  type AgentWorktreeBranch,
  type UncommittedChanges,
  type Project,
  type Provider,
} from '../../shared/project'
import type { Delegation } from '../../shared/delegation'
import { fetchAfterWorktreeRemoval } from './git-store'
import { api } from '../api'

type ProjectsState =
  { status: 'loading' } | { status: 'ready'; projects: Project[] } | { status: 'error' }

export const projectsState = signal<ProjectsState>({ status: 'loading' })

const collapsedGroups = signal(new Set(readStorage('collapsedGroups').split(' ').filter(Boolean)))

export function groupDisclosure(key: string) {
  const expanded = !collapsedGroups.value.has(key)
  return {
    expanded,
    toggle() {
      const next = new Set(collapsedGroups.peek())
      if (expanded) next.add(key)
      else next.delete(key)
      collapsedGroups.value = next
      writeStorage('collapsedGroups', [...next].join(' '))
    },
  }
}

export const agentIconPath =
  'M12 8V4H8M6 8h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2ZM2 14h2M20 14h2M15 13v2M9 13v2'

export async function loadProjects() {
  if (projectsState.peek().status === 'error') projectsState.value = { status: 'loading' }
  try {
    const response = await api.projects.$get()
    if (!response.ok) throw new Error()
    projectsState.value = { status: 'ready', projects: await response.json() }
  } catch {
    if (projectsState.peek().status !== 'ready') projectsState.value = { status: 'error' }
  }
}

function syncAgentSettings(statuses: AgentStatuses) {
  const state = projectsState.peek()
  if (state.status !== 'ready') return
  const outdated = (agent: Agent) =>
    !!statuses[agent.id] &&
    (agent.paused !== statuses[agent.id]?.paused ||
      !!agent.compactionPostponed !== !!statuses[agent.id]?.compactionPostponed)
  if (!state.projects.some(({ agents }) => agents.some(outdated))) return
  updateProjects((projects) =>
    projects.map((project) => ({
      ...project,
      agents: project.agents.map((agent) =>
        outdated(agent)
          ? {
              ...agent,
              paused: statuses[agent.id]?.paused,
              compactionPostponed: statuses[agent.id]?.compactionPostponed,
            }
          : agent,
      ),
    })),
  )
  if (getSelectedAgent()?.paused) setConversationMode('GUI')
}

let agentSyncVersion = 0
const closingAnimations = new Set<Promise<void>>()

async function waitForClosingAnimations() {
  while (closingAnimations.size) await Promise.allSettled(closingAnimations)
}

async function holdAgentSync(closing: Promise<void>) {
  closingAnimations.add(closing)
  try {
    await closing
  } finally {
    closingAnimations.delete(closing)
  }
}

export async function syncProjectAgents(statuses: AgentStatuses) {
  syncAgentSettings(statuses)
  const agentIds = Object.keys(statuses)
  const version = ++agentSyncVersion
  await waitForClosingAnimations()
  if (version !== agentSyncVersion) return
  const state = projectsState.peek()
  if (state.status !== 'ready') return
  const listed = state.projects.flatMap(({ agents }) => agents)
  const listedIds = new Set(listed.map(({ id }) => id))
  const named = listed.some(
    ({ id, isolation }) => isolation?.agentCreatesFolder && statuses[id]?.isolationFolder,
  )
  if (
    !agentIds.length ||
    (!named && listedIds.size === agentIds.length && agentIds.every((id) => listedIds.has(id)))
  )
    return
  try {
    const response = await api.projects.$get()
    if (!response.ok) return
    const projects = await response.json()
    await waitForClosingAnimations()
    if (version !== agentSyncVersion) return
    if (projectsState.peek() !== state) return await syncProjectAgents(statuses)
    projectsState.value = { status: 'ready', projects }
  } catch {
    return
  }
}

export function getSelectedAgent() {
  const hash = chatHash.value
  const state = projectsState.value
  if (!hash.startsWith('#chat/') || state.status !== 'ready') return

  for (const project of state.projects) {
    const agent = project.agents.find((item) => agentHash(project.id, item.id) === hash)
    if (agent) return { ...agent, projectId: project.id }
  }
}

export type WorktreeRef = { projectId: string; worktreeId: string }

export const browsedWorktree = signal<WorktreeRef | null>(null)

export function worktreePath({ projectId, worktreeId }: WorktreeRef) {
  const state = projectsState.value
  if (state.status !== 'ready') return ''
  const project = state.projects.find((item) => item.id === projectId)
  return project?.worktrees.find((item) => item.id === worktreeId)?.path ?? ''
}

export function viewedProject() {
  const projectId = (browsedWorktree.value ?? getSelectedAgent())?.projectId
  const state = projectsState.value
  if (state.status === 'ready') return state.projects.find((item) => item.id === projectId)
}

export function viewedWorkspacePath() {
  const place = browsedWorktree.value ?? getSelectedAgent()
  return place ? worktreePath(place) : ''
}

export function isolatedAgentsOf({ id, projectId }: { id: string; projectId: string }) {
  const state = projectsState.value
  if (state.status !== 'ready') return []
  const project = state.projects.find((item) => item.id === projectId)
  return project?.agents.filter(({ isolation }) => isolation?.sourceAgentId === id) ?? []
}

export const selectedAgentId = computed(() => getSelectedAgent()?.id)

export const selectedWorktreePath = computed(() => {
  const agent = getSelectedAgent()
  return agent ? worktreePath(agent) : ''
})

export const viewedWorkspaceKey = computed(() => {
  const tree = browsedWorktree.value
  return tree ? `${tree.projectId}/${tree.worktreeId}` : selectedAgentId.value
})

export function viewedWorkspaceQuery() {
  return browsedWorktree.peek() ?? { agentId: selectedAgentId.peek()! }
}

export function viewedFileQuery(path: string) {
  return { ...viewedWorkspaceQuery(), path }
}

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

export async function setAgentNotifications(agentId: string, enabled: boolean) {
  const show = (on: boolean) =>
    updateProjects((projects) =>
      projects.map((project) => ({
        ...project,
        agents: project.agents.map((agent) =>
          agent.id === agentId ? { ...agent, notificationsDisabled: !on } : agent,
        ),
      })),
    )
  show(enabled)
  try {
    const response = await api.agents[':id'].notifications.$put({
      param: { id: agentId },
      json: { enabled },
    })
    if (response.ok) return
    showMessage((await response.json()).error)
  } catch {
    showMessage('通知の設定を保存できませんでした')
  }
  show(!enabled)
}

export async function loadAgentWorktreeBranch(id: string): Promise<AgentWorktreeBranch | null> {
  try {
    const response = await api.agents[':id']['worktree-branch'].$get({ param: { id } })
    if (!response.ok) return null
    return await response.json()
  } catch {
    return null
  }
}

export async function loadUncommittedChanges(id: string): Promise<UncommittedChanges | null> {
  try {
    const response = await api.agents[':id']['worktree-changes'].$get({ param: { id } })
    if (!response.ok) return null
    return await response.json()
  } catch {
    return null
  }
}

export const nextAgentDialog = signal<{ project: Project; open: boolean } | null>(null)

function openNextAgentDialog(projectId: string) {
  const state = projectsState.value
  if (state.status !== 'ready') return
  const project = state.projects.find(({ id }) => id === projectId)
  if (project && !project.agents.length) nextAgentDialog.value = { project, open: true }
}

export function closeNextAgentDialog() {
  const dialog = nextAgentDialog.value
  if (dialog) nextAgentDialog.value = { ...dialog, open: false }
}

function leaveClosedAgent(projectId: string, id: string) {
  writeDraft(projectId, id, '')
  writeDraftReferences(projectId, id, [])
  const hash = agentHash(projectId, id)
  void draftFiles(hash, []).catch(() => {})
  if (chatHash.value === hash) navigate('', 'GUI')
}

export async function closeAgent(
  projectId: string,
  id: string,
  onClosed: () => Promise<void>,
  {
    addsNextAgent,
    ...options
  }: {
    addsNextAgent: boolean
    confirmed?: string
    deleteWorktree?: string
    deleteBranch?: string
    forceDeleteBranch?: boolean
    discardChanges?: string
    sharingAgentIds?: string[]
  },
) {
  try {
    const response = await api.agents[':id'].close.$post({
      param: { id },
      json: options,
    })
    const data = await response.json()
    if ('warning' in data) return { warning: data.warning, error: '' }
    if ('error' in data) return { error: data.error }
    if (options.deleteWorktree !== undefined) fetchAfterWorktreeRemoval(projectId)
    for (const closedId of [id, ...(options.sharingAgentIds ?? [])])
      leaveClosedAgent(projectId, closedId)
    const previous = projectsState.value
    await holdAgentSync(onClosed())
    if (projectsState.value === previous) {
      projectsState.value = { status: 'ready', projects: data.projects }
    } else {
      await loadProjects()
    }
    if ('notice' in data && data.notice) showMessage(data.notice)
    else if (addsNextAgent) openNextAgentDialog(projectId)
    return { error: '' }
  } catch {
    return { error: '通信に失敗しました。もう一度お試しください' }
  }
}

async function closeIfInactive(id: string) {
  try {
    const response = await api.agents[':id'].close.$post({
      param: { id },
      json: { keepIfActive: true },
    })
    const data = await response.json()
    if ('warning' in data) return { active: true }
    return 'error' in data ? { error: data.error } : { closed: true }
  } catch {
    return { error: '通信に失敗しました' }
  }
}

export function closeDelegatedAgents(
  projectId: string,
  ids: string[],
  onClosed: (closedIds: string[]) => Promise<void>,
) {
  async function closeInOrder() {
    const closedIds: string[] = []
    const errors: string[] = []
    let activeCount = 0
    for (const id of ids) {
      const { closed, active, error } = await closeIfInactive(id)
      if (closed) closedIds.push(id)
      if (active) activeCount++
      if (error) errors.push(error)
    }
    for (const id of closedIds) leaveClosedAgent(projectId, id)
    await onClosed(closedIds)
    updateProjects((projects) =>
      projects.map((project) => ({
        ...project,
        agents: project.agents.filter(({ id }) => !closedIds.includes(id)),
      })),
    )
    const notices = [
      ...(activeCount ? [`作業中や入力待ちなどになった${activeCount}つは残しました`] : []),
      ...(errors.length ? [`${errors.length}つを終了できませんでした。${errors[0]}`] : []),
    ]
    if (notices.length) showMessage(notices.join('。'))
  }
  return holdAgentSync(closeInOrder())
}

export const restartingAgentIds = signal<ReadonlySet<string>>(new Set())
export const startingAgentIds = signal<ReadonlySet<string>>(new Set())

export async function pauseAgent(id: string) {
  try {
    const response = await api.agents[':id'].pause.$post({ param: { id } })
    if (!response.ok) showMessage((await response.json()).error)
  } catch {
    showMessage('停止の結果を確認できません')
  }
}

export async function startAgent(id: string) {
  if (startingAgentIds.value.has(id)) return
  startingAgentIds.value = new Set([...startingAgentIds.value, id])
  try {
    const response = await api.agents[':id'].start.$post({ param: { id } })
    if (!response.ok) showMessage((await response.json()).error)
  } catch {
    showMessage('起動の結果を確認できません。TUIで状態を確認してください')
  }
  startingAgentIds.value = new Set([...startingAgentIds.value].filter((item) => item !== id))
}

async function whileRestarting(id: string, restart: () => Promise<string>) {
  restartingAgentIds.value = new Set([...restartingAgentIds.value, id])
  const error = await restart().catch(
    () => '再起動の結果を確認できません。TUIで状態を確認してください',
  )
  restartingAgentIds.value = new Set([...restartingAgentIds.value].filter((item) => item !== id))
  return error
}

async function showRestarting(id: string, restart: () => Promise<string>) {
  const error = await whileRestarting(id, restart)
  if (error) showMessage(error)
}

export function restartAgent(id: string) {
  return showRestarting(id, async () => {
    const response = await api.agents[':id'].restart.$post({ param: { id } })
    return response.ok ? '' : (await response.json()).error
  })
}

export function restartWithCompaction(id: string, postponed: boolean) {
  return showRestarting(id, async () => {
    const response = await api.agents[':id'].compaction.$put({
      param: { id },
      json: { postponed },
    })
    return response.ok ? '' : (await response.json()).error
  })
}

export function restartWithSettings(id: string, settings: AgentSettings) {
  return whileRestarting(id, async () => {
    const response = await api.agents[':id'].settings.$put({ param: { id }, json: settings })
    const error = response.ok ? '' : (await response.json()).error
    await loadProjects()
    return error
  })
}

export async function createAgent(
  projectId: string,
  input: {
    model: string | undefined
    effort: string | undefined
    permissionMode: Agent['permissionMode']
    skillsDisabled: Agent['skillsDisabled']
    compactionPostponed: Agent['compactionPostponed']
    remoteMcpNames: string[]
    name: string
    provider: Provider
    worktreeId: string
    delegation: Delegation | undefined
    sourceAgentId: string | undefined
  },
) {
  try {
    const response = await api.projects[':projectId'].agents.$post({
      param: { projectId },
      json: input,
    })
    const agent = await response.json()
    if ('error' in agent) return agent.error
    if ('accepted' in agent) return ''
    if (agent.outdatedBase)
      showMessage(`Fetch できなかったため、手元の ${agent.outdatedBase} から作成しました`)
    if (input.worktreeId === 'new') await loadProjects()
    const state = projectsState.value
    if (input.worktreeId !== 'new' && state.status === 'ready') {
      projectsState.value = {
        status: 'ready',
        projects: state.projects.map((project) =>
          project.id === projectId
            ? { ...project, agents: [...project.agents.filter(({ id }) => id !== agent.id), agent] }
            : project,
        ),
      }
    }
    navigate(agentHash(projectId, agent.id), 'GUI')
    return ''
  } catch {
    return input.delegation
      ? '結果を確認できませんでした。エージェント一覧と会話を確認してください'
      : 'エージェントを作成できませんでした'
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

export function updateProjects(update: (projects: Project[]) => Project[]) {
  const state = projectsState.value
  if (state.status === 'ready')
    projectsState.value = { status: 'ready', projects: update(state.projects) }
}

export function inOrder<T extends Record<K, string>, K extends string = 'id'>(
  items: T[],
  ids: string[],
  key = 'id' as K,
) {
  const rank = (item: T) => (ids.includes(item[key]) ? ids.indexOf(item[key]) : ids.length)
  return items.toSorted((a, b) => rank(a) - rank(b))
}

function delegationRoot(agent: Agent, agents: Agent[]): Agent {
  const sourceId = agent.delegatedFrom?.agentId ?? agent.isolation?.sourceAgentId
  const source = agents.find(({ id }) => id === sourceId)
  return source ? delegationRoot(source, agents) : agent
}

export function isDelegated(agent: Agent, agents: Agent[]) {
  return delegationRoot(agent, agents) !== agent
}

export type AgentFamily = { root: Agent; delegated: Agent[] }

export function agentFamiliesByWorktree(agents: Agent[]): AgentFamily[][] {
  const families = [...Map.groupBy(agents, (agent) => delegationRoot(agent, agents))].map(
    ([root, members]) => ({ root, delegated: members.filter((agent) => agent !== root) }),
  )
  return [...Map.groupBy(families, ({ root }) => root.worktreeId).values()]
}

export function delegatedAgentsOf(id: string, agents: Agent[]) {
  return agents.filter((agent) => agent.id !== id && delegationRoot(agent, agents).id === id)
}

export async function reorderAgents(projectId: string, listedIds: string[]) {
  const state = projectsState.value
  if (state.status !== 'ready') return
  const project = state.projects.find((item) => item.id === projectId)
  if (!project) return
  const previousIds = project.agents.map((agent) => agent.id)
  const families = agentFamiliesByWorktree(project.agents).flat()
  const movedIds = listedIds.flatMap((id) => [
    id,
    ...(families.find(({ root }) => root.id === id)?.delegated.map((agent) => agent.id) ?? []),
  ])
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
  const groups = agentFamiliesByWorktree(agents)
  for (const { delegated } of groups.flat()) {
    const agent = delegated.find((item) => item.id === agentId)
    if (agent)
      return reorderAgents(
        projectId,
        moved(delegated, agent, destination).map(({ id }) => id),
      )
  }
  const group = groups.find((item) => item.some(({ root }) => root.id === agentId))
  if (!group) return
  const family = group.find(({ root }) => root.id === agentId)!
  const toEnd = destination === 'top' || destination === 'bottom'
  const hasNeighbor = destination === 'up' ? group[0] !== family : group.at(-1) !== family
  const movesWithinGroup = toEnd || hasNeighbor
  const movesGroup = toEnd || !hasNeighbor
  const orderedGroup = movesWithinGroup ? moved(group, family, destination) : group
  const orderedGroups = movesGroup ? moved(groups, group, destination) : groups
  await reorderAgents(
    projectId,
    orderedGroups
      .flatMap((item) => (item === group ? orderedGroup : item))
      .map(({ root }) => root.id),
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
