import { CopyButton } from './copy-button'
import { BranchIcon, BranchName, currentBranch } from './branch'
import { getSelectedAgent, projectsState, type WorktreeRef } from './projects-store'
import './agent-place.css'

export function WorktreePlace({
  projectId,
  worktreeId,
  copyPath,
}: WorktreeRef & { copyPath?: boolean }) {
  const state = projectsState.value
  if (state.status !== 'ready') return null
  const project = state.projects.find((item) => item.id === projectId)
  const tree = project?.worktrees.find((item) => item.id === worktreeId)
  return (
    <span class="agent-place">
      {copyPath && tree?.path ? (
        <CopyButton
          key={tree.path}
          text={tree.path}
          label={<span class="place-project">{project?.name}</span>}
        />
      ) : (
        <span class="place-project">{project?.name}</span>
      )}
      {tree && (
        <>
          <BranchIcon worktreeId={tree.id} />
          <BranchName branch={currentBranch(projectId, tree.id, tree.branch)} />
        </>
      )}
    </span>
  )
}

export function AgentPlace() {
  const agent = getSelectedAgent()
  if (!agent) return null
  return <WorktreePlace projectId={agent.projectId} worktreeId={agent.worktreeId} />
}
