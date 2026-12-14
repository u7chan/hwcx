import { existsSync, readFileSync } from 'node:fs'
import type { Agent, Provider } from '../../shared/project'
import { registeredProjects } from './registry'
import { writeSettings } from './settings'

export type Target = Pick<Agent, 'model' | 'effort'> & {
  id: string
  cli: Provider
  cwd: string
  name: string
}
type SavedAgent = Agent & { projectId: string; provider: Provider }

export function savedAgents(dir: string): SavedAgent[] {
  const path = dir + '/agents.json'
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : []
}

export function readNames(dir: string): Record<string, string> {
  const path = dir + '/agent-names.json'
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {}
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

export function targets(dir: string): Target[] {
  return projectList(dir).flatMap((project) =>
    project.agents.flatMap((agent) => {
      const tree = project.worktrees.find((t) => t.id === agent.worktreeId)
      if (!agent.provider || !tree?.available) return []
      const cli = agent.provider
      const name = 'hwcx-' + agent.id
      return [
        {
          id: agent.id,
          cli,
          model: agent.model,
          effort: agent.effort,
          cwd: tree.path,
          name,
        },
      ]
    }),
  )
}
