import { signal } from 'hono/jsx/signal'
import type { Agent } from '../../shared/project'
import { api } from '../api'
import { showMessage } from '../dialog-store'
import { agentDisplayName } from '../projects/agent-status-store'
import { projectsState } from '../projects/projects-store'

export const restartingAllAgents = signal(false)

function namesOf(ids: Agent['id'][]) {
  const projects = projectsState.value.status === 'ready' ? projectsState.value.projects : []
  return projects
    .flatMap(({ agents }) => agents)
    .filter(({ id }) => ids.includes(id))
    .map(agentDisplayName)
    .join('、')
}

export async function restartAllAgents() {
  if (restartingAllAgents.value) return
  restartingAllAgents.value = true
  try {
    const response = await api.agents.restart.$post()
    const result = await response.json()
    if ('error' in result) showMessage(result.error)
    else {
      const { restarted, skipped, failed } = result
      const summary = restarted.length
        ? `${restarted.length}件のエージェントを再起動しました`
        : '再起動したエージェントはありません'
      const details = [
        skipped.length && `作業中などで見送り: ${namesOf(skipped)}`,
        failed.length && `再起動に失敗: ${namesOf(failed)}`,
      ].filter((detail) => typeof detail === 'string')
      showMessage(summary, undefined, details)
    }
  } catch {
    showMessage('再起動の結果を確認できません。エージェント一覧で状態を確認してください')
  }
  restartingAllAgents.value = false
}
