import { existsSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import type { Agent, Provider } from '../shared/project'
import { projects } from './sample-projects'

export type Target = {
  closedAt?: number
  resumeId?: string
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

type AgentState = { closedAt?: number; threadPrefix?: string; resumeId?: string }

export function agentStates(dir: string): Record<string, AgentState> {
  const path = dir + '/agent-states.json'
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {}
}

export function setAgentState(dir: string, id: string, state: AgentState) {
  writeSettings(dir + '/agent-states.json', { ...agentStates(dir), [id]: state })
}

export function projectList(dir: string, states = agentStates(dir)) {
  const saved = savedAgents(dir)
  const names = readNames(dir)
  return projects.map((project) => ({
    ...project,
    worktrees: project.worktrees.map((tree) => ({
      ...tree,
      available: !!statSync(tree.path, { throwIfNoEntry: false })?.isDirectory(),
    })),
    agents: [...project.agents, ...saved.filter((a) => a.projectId === project.id)].map(
      (agent) => ({
        ...agent,
        closedAt: states[agent.id]?.closedAt,
        name: names[project.id + '/' + agent.id] ?? agent.name,
      }),
    ),
  }))
}

const originalNames = {
  agy: 'hwcx-sandbox-agy',
  codex: 'hwcx-sandbox',
  claude: 'hwcx-sandbox-claude',
}

export function targets(dir: string): Target[] {
  const states = agentStates(dir)
  return projectList(dir, states).flatMap((project) =>
    project.agents.flatMap((agent) => {
      const tree = project.worktrees.find((t) => t.id === agent.worktreeId)
      if (!agent.provider || !tree) return []
      const cli = agent.provider
      const name = agent.id === cli ? originalNames[cli] : 'hwcx-' + agent.id
      return [
        {
          id: agent.id,
          cli,
          cwd: tree.path,
          name,
          closedAt: agent.closedAt,
          resumeId: states[agent.id]?.resumeId,
        },
      ]
    }),
  )
}
