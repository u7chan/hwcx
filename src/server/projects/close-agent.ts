import type { agentStatuses, closeTerminal } from '../terminal/terminal'
import { isRestarting } from '../terminal/terminal'
import {
  agentsSharingWorktree,
  findTarget,
  projectList,
  removableWorktreeRoot,
  removeAgent,
  savedAgents,
  type Target,
} from './agents'
import { deleteLocalBranch, prepareAgentBranchDeletion } from './cleanup'
import { isClean, removeWorktree } from './repositories'

export type CloseRequest = {
  confirmed?: string
  deleteWorktree?: string
  deleteBranch?: string
  forceDeleteBranch?: boolean
  sharingAgentIds?: string[]
}

function sharingAgentsChanged(dir: string, id: string, expectedIds: string[]) {
  const currentIds = agentsSharingWorktree(dir, id).map((agent) => agent.id)
  return new Set(currentIds).symmetricDifference(new Set(expectedIds)).size > 0
}

async function checkWorktreeRemoval(
  dir: string,
  { id, cwd }: Target,
  { deleteWorktree, deleteBranch, forceDeleteBranch, sharingAgentIds = [] }: CloseRequest,
): Promise<{ error: string } | { removeBranch?: () => boolean }> {
  if (deleteWorktree === undefined) return {}
  if (deleteWorktree !== cwd || !removableWorktreeRoot(dir, id, cwd))
    return { error: 'メインの作業先は削除できません' }
  if (!(await isClean(cwd)))
    return {
      error:
        '作業先の状態を確認してください。未コミットの変更や未追跡ファイルがある場合は削除できません',
    }
  if (sharingAgentsChanged(dir, id, sharingAgentIds))
    return {
      error:
        'このワークツリーを使うエージェントが変わりました。画面を再読み込みしてからお試しください',
    }
  if (deleteBranch === undefined) return {}
  const force = !!forceDeleteBranch
  const prepared = prepareAgentBranchDeletion(dir, id, cwd, deleteBranch, force)
  if ('error' in prepared) return prepared
  const { root, targets } = prepared
  return { removeBranch: () => deleteLocalBranch(root, deleteBranch, { force, targets }) }
}

export async function closeAgent(
  dir: string,
  agent: Target,
  request: CloseRequest,
  {
    closing,
    close,
    getAgentStatuses,
  }: {
    closing: Set<string>
    close: typeof closeTerminal
    getAgentStatuses: typeof agentStatuses
  },
) {
  const { confirmed, sharingAgentIds = [] } = request
  const removesWorktree = request.deleteWorktree !== undefined
  const removal = await checkWorktreeRemoval(dir, agent, request)
  if ('error' in removal) return { error: removal.error }
  const sharingAgents = agentsSharingWorktree(dir, agent.id).filter(({ id }) =>
    sharingAgentIds.includes(id),
  )
  const targets = [agent, ...sharingAgents.flatMap(({ id }) => findTarget(dir, id) ?? [])]
  const targetIds = targets.map(({ id }) => id)
  if (targetIds.some((id) => closing.has(id) || isRestarting(id))) return { error: '処理中です' }
  for (const id of targetIds) closing.add(id)
  try {
    const statuses = sharingAgents.length
      ? await getAgentStatuses(
          savedAgents(dir).filter(({ id }) => targetIds.includes(id)),
          dir,
        )
      : {}
    const states = Object.values(statuses).map(({ state }) => state)
    const warning = ['blocked', 'working'].find((state) => states.includes(state))
    if (warning && confirmed !== warning && confirmed !== 'blocked') return { warning }
    for (const target of targets) {
      const result = await close(target, statuses[target.id]?.state ?? confirmed ?? '')
      if (result.warning) return { warning: result.warning }
    }
    if (removesWorktree) {
      const root = removableWorktreeRoot(dir, agent.id, agent.cwd)
      const changed = sharingAgentsChanged(dir, agent.id, sharingAgentIds)
      if (!root || changed || !removeWorktree(root, agent.cwd))
        return {
          error: 'ワークツリーを削除できませんでした。使用状況やロック、変更内容を確認してください',
        }
    }
    for (const id of targetIds) removeAgent(dir, id)
    const branchKept = removal.removeBranch && !removal.removeBranch()
    return {
      projects: projectList(dir),
      ...(branchKept
        ? { branchError: 'ワークツリーは削除しましたが、ブランチを削除できませんでした' }
        : {}),
    }
  } finally {
    for (const id of targetIds) closing.delete(id)
  }
}
