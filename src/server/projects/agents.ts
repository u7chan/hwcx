import type { Agent, Provider } from '../../shared/project'
import { registeredProject, registeredProjects } from './registry'
import { readSettings, writeSettings } from '../settings'

export type Target = Pick<Agent, 'model' | 'effort'> & {
  id: string
  cli: Provider
  cwd: string
  name: string
}
type SavedAgent = Agent & { projectId: string; provider: Provider }

export function savedAgents(dir: string): SavedAgent[] {
  return readSettings(dir + '/agents.json', [])
}

export function readNames(dir: string): Record<string, string> {
  return readSettings(dir + '/agent-names.json', {})
}

export function removeAgent(dir: string, id: string) {
  const saved = savedAgents(dir)
  const agent = saved.find((item) => item.id === id)
  if (!agent) return
  writeSettings(
    dir + '/agents.json',
    saved.filter((item) => item.id !== id),
  )
  const names = readNames(dir)
  const key = agent.projectId + '/' + id
  if (key in names) {
    delete names[key]
    writeSettings(dir + '/agent-names.json', names)
  }
}

export function projectList(dir: string) {
  const saved = savedAgents(dir)
  const names = readNames(dir)
  return registeredProjects(dir).map((project) => ({
    ...project,
    agents: saved
      .filter((a) => a.projectId === project.id)
      .map(({ projectId, ...agent }) => ({
        ...agent,
        name: names[projectId + '/' + agent.id] ?? agent.name,
      })),
  }))
}

// Only a linked worktree used by this agent alone may be removed with it.
export function removableWorktreeRoot(dir: string, agentId: string, path: string) {
  const project = projectList(dir).find((item) =>
    item.agents.some((agent) => agent.id === agentId && agent.worktreeId === path),
  )
  if (!project) return
  const linked = project.worktrees.some(
    (tree) => tree.id !== 'main' && tree.path === path && tree.available,
  )
  const shared = project.agents.some((agent) => agent.id !== agentId && agent.worktreeId === path)
  if (linked && !shared) return project.worktrees[0]?.path
}

// Resolve one agent without inspecting every registered repository.
export function findTarget(dir: string, id: string): Target | undefined {
  const agent = savedAgents(dir).find((item) => item.id === id)
  if (!agent?.provider) return
  const tree = registeredProject(dir, agent.projectId)?.worktrees.find(
    (item) => item.id === agent.worktreeId,
  )
  if (!tree?.available) return
  return {
    id,
    cli: agent.provider,
    model: agent.model,
    effort: agent.effort,
    cwd: tree.path,
    name: 'hwcx-' + id,
  }
}
