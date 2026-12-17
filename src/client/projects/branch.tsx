import { gitStates } from './git-store'
import { MiddleEllipsis } from './middle-ellipsis'

export function BranchIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      stroke-width="1.4"
    >
      <circle cx="4" cy="3" r="1.5" />
      <circle cx="4" cy="13" r="1.5" />
      <circle cx="12" cy="5" r="1.5" />
      <path d="M4 4.5v7M12 6.5c0 3-8 2-8 5" />
    </svg>
  )
}

export function BranchName({ branch }: { branch: string }) {
  const characters = Array.from(branch)
  return (
    <MiddleEllipsis
      key={branch}
      class="branch-name"
      head={characters.slice(0, -5).join('')}
      tail={characters.slice(-5).join('')}
    />
  )
}

export function currentBranch(projectId: string, treeId: string, branch: string) {
  const branches = gitStates.value[projectId]?.branches
  return branches?.find((item) => item.id === treeId)?.branch ?? branch
}
