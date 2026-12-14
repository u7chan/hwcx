import { existsSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import type { Agent, Provider } from '../../shared/project'
import { projects } from './sample-projects'

export type Target = Pick<Agent, 'model' | 'effort'> & {
  id: string
  cli: Provider
  cwd: string
  name: string
}
type SavedAgent = Agent & { projectId: string; provider: Provider }

export function writeSettings(path: string, data: unknown) {
  writeFileSync(path + '.tmp', JSON.stringify(data), { mode: 0o600 })
  renameSync(path + '.tmp', path)
}

export function savedAgents(dir: string): SavedAgent[] {
  const path = dir + '/agents.json'
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : []
}

export function readNames(dir: string): Record<string, string> {
  const path = dir + '/agent-names.json'
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {}
}

function agentStates(dir: string): Record<string, { closedAt?: number }> {
  const path = dir + '/agent-states.json'
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {}
}

export function removeAgent(dir: string, id: string) {
  const saved = savedAgents(dir)
  const agent = saved.find((item) => item.id === id)
  if (agent) {
    writeSettings(
      dir + '/agents.json',
      saved.filter((item) => item.id !== id),
    )
  } else {
    // Built-in agents would otherwise reappear after a restart.
    writeSettings(dir + '/agent-states.json', {
      ...agentStates(dir),
      [id]: { closedAt: Date.now() },
    })
  }
  const names = readNames(dir)
  const projectId =
    agent?.projectId ?? projects.find((project) => project.agents.some((a) => a.id === id))?.id
  const key = projectId + '/' + id
  if (key in names) {
    delete names[key]
    writeSettings(dir + '/agent-names.json', names)
  }
}

export function projectList(dir: string) {
  const states = agentStates(dir)
  const saved = savedAgents(dir)
  const names = readNames(dir)
  return projects.map((project) => ({
    ...project,
    worktrees: project.worktrees.map((tree) => ({
      ...tree,
      available: !!statSync(tree.path, { throwIfNoEntry: false })?.isDirectory(),
    })),
    agents: [...project.agents, ...saved.filter((a) => a.projectId === project.id)]
      .filter((agent) => !states[agent.id]?.closedAt)
      .map((agent) => ({
        ...agent,
        name: names[project.id + '/' + agent.id] ?? agent.name,
      })),
  }))
}

const originalNames = {
  agy: 'hwcx-sandbox-agy',
  codex: 'hwcx-sandbox',
  claude: 'hwcx-sandbox-claude',
}

export function targets(dir: string): Target[] {
  return projectList(dir).flatMap((project) =>
    project.agents.flatMap((agent) => {
      const tree = project.worktrees.find((t) => t.id === agent.worktreeId)
      if (!agent.provider || !tree) return []
      const cli = agent.provider
      const name = agent.id === cli ? originalNames[cli] : 'hwcx-' + agent.id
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
