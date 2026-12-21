import type { Child } from 'hono/jsx'
import { agentIdPattern, publicAgentId } from '../../shared/messaging'
import { agentHash } from '../../shared/project'
import { projectsState } from './projects-store'

export function agentPage(id: string) {
  const state = projectsState.value
  if (state.status !== 'ready') return
  for (const project of state.projects) {
    const agent = project.agents.find((a) => publicAgentId(a.id) === id)
    if (agent) return agentHash(project.id, agent.id)
  }
}

export function linkAgentIds(text: string): Child[] {
  return text.split(new RegExp(`(${agentIdPattern.source})`)).map((part, i) => {
    const href = i % 2 ? agentPage(part) : undefined
    return href ? (
      <a class="agent-id-link" href={href}>
        {part}
      </a>
    ) : (
      part
    )
  })
}
