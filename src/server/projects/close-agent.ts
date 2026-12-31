import { isInactive } from '../../shared/project'
import type { agentStatuses, closeTerminal } from '../terminal/terminal'
import { isRestarting } from '../terminal/terminal'
import {
  agentsSharingWorktree,
  findTarget,
  projectList,
  removeAgent,
  savedAgents,
  type Target,
} from './agents'
import { prepareWorktreeRemoval } from './cleanup'
import { isWorktreeUnregistered, removeWorktree, uncommittedChanges } from './repositories'

export type CloseRequest = {
  confirmed?: string
  keepIfActive?: boolean
  deleteWorktree?: string
  deleteBranch?: string
  forceDeleteBranch?: boolean
  discardChanges?: string
  sharingAgentIds?: string[]
}

function sharingAgentsChanged(dir: string, id: string, expectedIds: string[]) {
  const currentIds = agentsSharingWorktree(dir, id).map((agent) => agent.id)
  return new Set(currentIds).symmetricDifference(new Set(expectedIds)).size > 0
}

async function uncommittedChangesError(cwd: string, confirmedFingerprint?: string) {
  const changes = await uncommittedChanges(cwd)
  if (!changes) return '作業先の状態を確認できませんでした'
  if (confirmedFingerprint === undefined)
    return changes.count ? '未コミットの変更があります。内容を確認してください' : undefined
  if (!changes.count || changes.fingerprint !== confirmedFingerprint)
    return '未コミットの変更の内容が変わりました。もう一度確認してください'
  if (changes.containsRepository)
    return 'サブモジュールや別の Git リポジトリを含むため、変更を破棄して削除できません'
}

async function removalConflict(
  dir: string,
  { id, cwd }: Target,
  { discardChanges, sharingAgentIds = [] }: CloseRequest,
) {
  const changesError = await uncommittedChangesError(cwd, discardChanges)
  if (changesError) return changesError
  if (sharingAgentsChanged(dir, id, sharingAgentIds))
    return 'このワークツリーを使うエージェントが変わりました。画面を再読み込みしてからお試しください'
}

export async function closeAgent(
  dir: string,
  agent: Target,
  request: CloseRequest,
  {
    closing,
    close,
    getAgentStatuses,
    delegatingAgentIds,
  }: {
    closing: Set<string>
    close: typeof closeTerminal
    getAgentStatuses: typeof agentStatuses
    delegatingAgentIds: () => Set<string>
  },
) {
  const { confirmed, sharingAgentIds = [], deleteWorktree } = request
  if (deleteWorktree !== undefined && deleteWorktree !== agent.cwd)
    return { error: 'メインの作業先は削除できません' }
  const prepareRemoval = () =>
    prepareWorktreeRemoval(
      dir,
      agent.id,
      agent.cwd,
      request.deleteBranch,
      request.forceDeleteBranch,
    )
  const removal = deleteWorktree === undefined ? undefined : prepareRemoval()
  if (removal) {
    if ('error' in removal) return removal
    const error = await removalConflict(dir, agent, request)
    if (error) return { error }
  }
  const sharingAgents = agentsSharingWorktree(dir, agent.id).filter(({ id }) =>
    sharingAgentIds.includes(id),
  )
  const targets = [agent, ...sharingAgents.flatMap(({ id }) => findTarget(dir, id) ?? [])]
  const targetIds = targets.map(({ id }) => id)
  if (targetIds.some((id) => closing.has(id) || isRestarting(id))) return { error: '処理中です' }
  for (const id of targetIds) closing.add(id)
  try {
    if (request.keepIfActive) {
      const saved = savedAgents(dir).filter(({ id }) => id === agent.id)
      const status = (await getAgentStatuses(saved, dir))[agent.id]
      if (!isInactive(status) || delegatingAgentIds().has(agent.id)) return { warning: 'active' }
    }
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
    const notices: string[] = []
    if (removal) {
      const error = await removalConflict(dir, agent, request)
      if (error) return { error }
      const current = prepareRemoval()
      if ('error' in current) return current
      if (
        current.root !== removal.root ||
        current.linked.branch !== removal.linked.branch ||
        current.linked.head !== removal.linked.head
      )
        return { error: 'ブランチの状態が変わりました。画面を開き直してからお試しください' }
      const force = request.discardChanges !== undefined
      if (!removeWorktree(current.root, agent.cwd, { force })) {
        if (!isWorktreeUnregistered(current.root, agent.cwd))
          return {
            error:
              'ワークツリーを削除できませんでした。使用状況やロック、変更内容を確認してください',
          }
        notices.push(
          `ワークツリーは削除しましたが、フォルダーが一部残っています。開発サーバーなどが動いていれば止めてから、フォルダーを削除してください: ${agent.cwd}`,
        )
      }
      if (current.removeBranch && !current.removeBranch())
        notices.push('ワークツリーは削除しましたが、ブランチを削除できませんでした')
    }
    for (const id of targetIds) removeAgent(dir, id)
    return {
      projects: projectList(dir),
      ...(notices.length ? { notice: notices.join('\n') } : {}),
    }
  } finally {
    for (const id of targetIds) closing.delete(id)
  }
}
