import { randomBytes } from 'node:crypto'
import { rmdirSync, rmSync } from 'node:fs'
import { shortAgentId } from '../../shared/messaging'
import { isGeneratedAgentId, terminalName } from './agent-id'
import type { Isolation } from '../../shared/isolation'
import type { Agent, Project, Provider } from '../../shared/project'
import { isolatedDir } from '../isolation/paths'
import { isOutOfReach } from '../isolation/reach'
import { keepNameInUsageLog } from '../isolation/usage-log'
import { projectCheckout, projectNames, registeredProjects, registeredWorktrees } from './registry'
import { removeAgentSession } from './sessions'
import { reorder } from '../order'
import { readSettings, writeSettings } from '../settings'

export type Target = Pick<
  Agent,
  | 'paused'
  | 'model'
  | 'effort'
  | 'permissionMode'
  | 'skillsDisabled'
  | 'compactionPostponed'
  | 'remoteMcpServers'
> & {
  isolation?: Isolation & { dir: string }
  id: string
  cli: Provider
  cwd: string
  name: string
}
export type Workspace = {
  cwd: string
  agentId?: string
  cli?: Provider
  isolation?: Target['isolation']
}
type SavedAgent = Agent & { projectId: string }

export function savedAgents(dir: string): SavedAgent[] {
  return readSettings(dir + '/agents.json', [])
}

export function newAgentId(dir: string) {
  const taken = new Set(savedAgents(dir).map((agent) => shortAgentId(agent.id)))
  let id
  do id = randomBytes(12).toString('hex')
  while (taken.has(shortAgentId(id)))
  return id
}

export function readNames(dir: string): Record<string, string> {
  return readSettings(dir + '/agent-names.json', {})
}

export function namedAgents(dir: string) {
  const names = readNames(dir)
  return savedAgents(dir).map((agent) => ({
    ...agent,
    name: names[agent.projectId + '/' + agent.id] ?? agent.name,
  }))
}

function agentsByProject(dir: string) {
  return Map.groupBy(namedAgents(dir), (agent) => agent.projectId)
}

export function agentDirectory(dir: string) {
  const groups = agentsByProject(dir)
  return projectNames(dir).flatMap(({ id, name }) =>
    (groups.get(id) ?? []).map((agent) => ({ ...agent, project: name })),
  )
}

export function removeAgent(dir: string, id: string) {
  const saved = savedAgents(dir)
  const agent = saved.find((item) => item.id === id)
  if (!agent) return
  if (agent.isolation?.agentCreatesFolder) {
    const target = findTarget(dir, id)
    if (target) {
      try {
        rmdirSync(target.cwd + '/' + agent.isolation.folder)
      } catch (error) {
        if (!['ENOENT', 'ENOTEMPTY'].includes((error as NodeJS.ErrnoException).code ?? ''))
          throw error
      }
    }
  }
  writeSettings(
    dir + '/agents.json',
    saved.filter((item) => item.id !== id),
  )
  if (isGeneratedAgentId(id)) {
    rmSync(dir + '/messaging/' + id, { recursive: true, force: true })
    if (agent.provider === 'agy')
      rmSync(dir + '/messaging/agy-' + id, { recursive: true, force: true })
  }
  const names = readNames(dir)
  const key = agent.projectId + '/' + id
  if (agent.isolation) {
    rmSync(isolatedDir(dir, id), { recursive: true, force: true })
    keepNameInUsageLog(dir, id, names[key] ?? agent.name)
  }
  if (key in names) {
    delete names[key]
    writeSettings(dir + '/agent-names.json', names)
  }
  removeAgentSession(dir, id)
}

export function updateAgent(dir: string, id: string, changes: Partial<Agent>) {
  const saved = savedAgents(dir)
  if (!saved.some((agent) => agent.id === id)) return false
  writeSettings(
    dir + '/agents.json',
    saved.map((agent) => (agent.id === id ? { ...agent, ...changes } : agent)),
  )
  return true
}

export function setAgentNotifications(dir: string, id: string, enabled: boolean) {
  return updateAgent(dir, id, { notificationsDisabled: enabled ? undefined : true })
}

export function setCompactionPostponed(dir: string, id: string, postponed: boolean) {
  return updateAgent(dir, id, { compactionPostponed: postponed })
}

export function forgetUnsentTask(dir: string, id: string) {
  const isolation = savedAgents(dir).find((agent) => agent.id === id)?.isolation
  if (isolation?.unsentTask)
    updateAgent(dir, id, { isolation: { ...isolation, unsentTask: undefined } })
}

export function reorderAgents(dir: string, projectId: string, ids: string[]) {
  const saved = savedAgents(dir)
  const reordered = reorder(
    saved.filter((agent) => agent.projectId === projectId),
    ids,
  )
  if (!reordered) return false
  writeSettings(
    dir + '/agents.json',
    saved.map((agent) => (agent.projectId === projectId ? reordered.shift()! : agent)),
  )
  return true
}

function favoritePathsOutOfReach(
  dir: string,
  { id, isolation }: SavedAgent,
  { favoritePaths }: Project,
) {
  if (!isolation) return {}
  const scope = { ...isolation, dir: isolatedDir(dir, id) }
  return {
    favoritePathsOutOfReach: favoritePaths
      .map(({ path }) => path)
      .filter((path) => isOutOfReach(scope, path)),
  }
}

export function projectList(dir: string) {
  const groups = agentsByProject(dir)
  return registeredProjects(dir).map((project) => ({
    ...project,
    agents: (groups.get(project.id) ?? []).map((saved) => {
      const { projectId: _projectId, ...agent } = saved
      return { ...agent, ...favoritePathsOutOfReach(dir, saved, project) }
    }),
  }))
}

export function agentCheckout(dir: string, agentId: string) {
  const agent = savedAgents(dir).find((item) => item.id === agentId)
  if (!agent) return
  const project = projectCheckout(dir, agent.projectId)
  if (!project) return
  const linked = project.worktrees.find(
    (tree) => tree.id !== 'main' && tree.path === agent.worktreeId && tree.available,
  )
  return { project, linked }
}

export function agentsSharingWorktree(dir: string, agentId: string) {
  const saved = savedAgents(dir)
  const agent = saved.find((item) => item.id === agentId)
  return saved.filter(
    (item) =>
      item.id !== agentId &&
      item.projectId === agent?.projectId &&
      item.worktreeId === agent.worktreeId,
  )
}

export function findWorktreeWorkspace(
  dir: string,
  projectId: string,
  worktreeId: string,
): Workspace | undefined {
  const tree = registeredWorktrees(dir, projectId)?.find((item) => item.id === worktreeId)
  if (tree?.available) return { cwd: tree.path }
}

export function findTarget(dir: string, id: string): Target | undefined {
  const agent = savedAgents(dir).find((item) => item.id === id)
  if (!agent) return
  const workspace = findWorktreeWorkspace(dir, agent.projectId, agent.worktreeId)
  if (workspace) return toTarget(dir, agent, workspace.cwd)
}

export function findClosableTarget(dir: string, id: string): Target | undefined {
  const agent = savedAgents(dir).find((item) => item.id === id)
  return agent && (findTarget(dir, id) ?? toTarget(dir, agent, agent.worktreeId))
}

function toTarget(dir: string, agent: SavedAgent, cwd: string): Target {
  const { id } = agent
  return {
    id,
    cli: agent.provider,
    ...(agent.paused ? { paused: agent.paused } : {}),
    model: agent.model,
    effort: agent.effort,
    permissionMode: agent.permissionMode,
    skillsDisabled: agent.skillsDisabled,
    compactionPostponed: agent.compactionPostponed,
    remoteMcpServers: agent.remoteMcpServers,
    ...(agent.isolation ? { isolation: { ...agent.isolation, dir: isolatedDir(dir, id) } } : {}),
    cwd,
    name: terminalName(id),
  }
}
