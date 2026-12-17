import { BranchIcon, BranchName, currentBranch } from './branch'
import { getSelectedAgent, projectsState } from './projects-store'
import './agent-place.css'

export function AgentPlace() {
  const agent = getSelectedAgent()
  const state = projectsState.value
  if (!agent || state.status !== 'ready') return null
  const project = state.projects.find((item) => item.id === agent.projectId)
  const tree = project?.worktrees.find((item) => item.id === agent.worktreeId)
  return (
    <span class="agent-place">
      <span class="place-project">{project?.name}</span>
      {tree && (
        <>
          <BranchIcon worktreeId={tree.id} />
          <BranchName branch={currentBranch(agent.projectId, tree.id, tree.branch)} />
        </>
      )}
    </span>
  )
}
