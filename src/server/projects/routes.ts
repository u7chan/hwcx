import {
  agentWorktreeBranch,
  cleanupProject,
  deleteLocalBranch,
  prepareAgentBranchDeletion,
  projectCleanupInfo,
} from './cleanup'
import { syncProject } from './sync'
import { createWorktree, isClean, removeWorktree } from './repositories'
import { cloneProject } from './clone'
import { initializeProject } from './initialize'
import { browse } from './directories'
import { writeSettings } from '../settings'
import { readRemoteMcp } from '../mcp/remote-registry'
import { registerProject, reorderProjects, unregisterProject } from './registry'
import { Hono } from 'hono'
import type { AuthBindings } from '../auth/auth'
import { forgetProjectChoices } from '../app-settings/last-choices'
import { validator } from 'hono/validator'
import { getCatalog } from '../providers/models'
import { providers } from '../providers/providers'
import {
  agentStatuses,
  closeTerminal,
  isRestarting,
  openTerminal,
  restartTerminal,
} from '../terminal/terminal'
import { NotInstalledError } from '../terminal/installation'
import type { HistoryEvents } from '../conversation/events'
import type { SelfRestart } from '../self-restart/self-restart'
import {
  canDisableSkills,
  isPermissionMode,
  type AgentStatuses,
  type NewAgent,
} from '../../shared/project'
import {
  agentsSharingWorktree,
  removableWorktreeRoot,
  removeAgent,
  reorderAgents,
  readNames,
  projectList,
  savedAgents,
  setAgentNotifications,
  findTarget,
  findWorktreeWorkspace,
} from './agents'
import { startFirstAgyConversation, type Launch } from './launch'
import type { AgentMessages } from '../messaging/messages'
import { findDelegationPrompt, normalizeDelegationMessage } from '../messaging/delegation-prompts'
import type { DelegationReservations } from '../messaging/delegation-reservations'
import { delegationTriggers } from '../../shared/delegation'

const reservationErrors = {
  exists: 'この会話にはすでに依頼の予約があります。取り消してからお試しください',
  noConversation: '依頼元の会話が始まっていません。メッセージを送ってからお試しください',
  changed: '予約の途中で作業が進みました。もう一度お試しください',
  notGitHub: 'GitHub のリポジトリではないため、PR を待つ予約はできません',
}

const nameError = '名前は1〜64文字で入力してください'

function agentName(value: unknown) {
  const name = typeof value === 'string' ? value.trim() : ''
  if (name && name.length <= 64 && !/[\r\n]/.test(name)) return name
}

const orderValidator = validator('json', (body: { ids: string[] }, c) => {
  if (!Array.isArray(body?.ids)) return c.json({ error: '並び順を指定してください' }, 400)
  return { ids: body.ids }
})

export function agentSelector(dir: string, closing: Set<string>) {
  return validator('query', (query: { agentId?: string }, c) => {
    const id = query.agentId ?? ''
    const agent = findTarget(dir, id)
    if (!agent || closing.has(id)) return c.json({ error: '不明なエージェントです' }, 400)
    c.env.target = agent
    return { agentId: id }
  })
}

export function workspaceSelector(dir: string, closing: Set<string>) {
  return validator(
    'query',
    (query: { agentId?: string; projectId?: string; worktreeId?: string }, c) => {
      const { agentId, projectId = '', worktreeId = '' } = query
      if (agentId !== undefined) {
        const agent = findTarget(dir, agentId)
        if (!agent || closing.has(agentId)) return c.json({ error: '不明なエージェントです' }, 400)
        c.env.workspace = { cwd: agent.cwd, agentId, cli: agent.cli }
        return { agentId }
      }
      const workspace = findWorktreeWorkspace(dir, projectId, worktreeId)
      if (!workspace) return c.json({ error: '不明なワークツリーです' }, 400)
      c.env.workspace = workspace
      return { projectId, worktreeId }
    },
  )
}

export function projectRoutes(
  dir: string,
  closing: Set<string>,
  {
    open,
    close,
    restart,
    events,
    getAgentStatuses,
    selfRestart,
    messages,
    launch,
    reservations,
  }: {
    open: typeof openTerminal
    close: typeof closeTerminal
    restart: typeof restartTerminal
    events: HistoryEvents
    getAgentStatuses: typeof agentStatuses
    selfRestart: SelfRestart
    messages: Pick<AgentMessages, 'hasConversation'>
    launch: Launch
    reservations: Pick<DelegationReservations, 'reserve'>
  },
) {
  return new Hono<{ Bindings: AuthBindings }>()
    .get('/models', async (c) => c.json(await getCatalog()))
    .get(
      '/directories',
      validator('query', (query: { path?: string }) => query),
      (c) => {
        const listing = browse(dir, c.req.valid('query').path ?? '')
        if (!listing) return c.json({ error: 'フォルダーを開けませんでした' }, 400)
        return c.json(listing, 200)
      },
    )
    .get('/projects', (c) => c.json(projectList(dir)))
    .get('/projects/:projectId/cleanup', async (c) => {
      const info = await projectCleanupInfo(dir, c.req.param('projectId'))
      if (!info) return c.json({ error: 'プロジェクトが見つかりません' }, 404)
      return c.json(info, 200)
    })
    .post(
      '/projects/:projectId/cleanup',
      validator(
        'json',
        (body: { worktrees?: unknown; branches?: unknown; forceBranches?: unknown }, c) => {
          const toStrings = (value: unknown) =>
            value === undefined
              ? []
              : Array.isArray(value) &&
                  value.every((item): item is string => typeof item === 'string')
                ? value
                : undefined
          const worktrees = toStrings(body?.worktrees)
          const branches = toStrings(body?.branches)
          const forceBranches = toStrings(body?.forceBranches)
          if (!worktrees || !branches || !forceBranches)
            return c.json({ error: '削除対象を指定してください' }, 400)
          if (!worktrees.length && !branches.length)
            return c.json({ error: '削除対象を選択してください' }, 400)
          return { worktrees, branches, forceBranches }
        },
      ),
      async (c) => {
        const result = await cleanupProject(dir, c.req.param('projectId'), c.req.valid('json'))
        if (!result) return c.json({ error: 'プロジェクトが見つかりません' }, 404)
        return c.json(result, 200)
      },
    )
    .post(
      '/projects/:projectId/git',
      validator(
        'json',
        (
          body: {
            action: 'auto' | 'fetch' | 'pull' | 'switch'
            worktreeId?: string
            branch?: string
          },
          c,
        ) => {
          if (!['auto', 'fetch', 'pull', 'switch'].includes(body?.action))
            return c.json({ error: '不明な Git 操作です' }, 400)
          return body
        },
      ),
      async (c) => {
        const { action, worktreeId, branch } = c.req.valid('json')
        const projectId = c.req.param('projectId')
        const result = await syncProject(dir, projectId, action, worktreeId, branch)
        if ('error' in result) return c.json({ error: result.error }, 200)
        const pulled = action === 'pull' && result.hasRemote
        const restarting = pulled && selfRestart.startAfterPull(projectId, worktreeId)
        return c.json({ ...result, restarting }, 200)
      },
    )
    .delete('/projects/:projectId', (c) => {
      const id = c.req.param('projectId')
      if (savedAgents(dir).some((agent) => agent.projectId === id))
        return c.json({ error: '登録を解除するには、先にエージェントをすべて閉じてください' }, 409)
      if (!unregisterProject(dir, id)) return c.json({ error: 'プロジェクトが見つかりません' }, 404)
      forgetProjectChoices(dir, id)
      return c.json(projectList(dir), 200)
    })
    .put('/projects/order', orderValidator, (c) => {
      if (!reorderProjects(dir, c.req.valid('json').ids))
        return c.json(
          { error: 'プロジェクトの一覧が変わっています。再読み込みしてからお試しください' },
          409,
        )
      return c.json(projectList(dir), 200)
    })
    .post(
      '/projects/clone',
      validator('json', (body: { url: string; path: string }, c) => {
        if (typeof body?.url !== 'string' || typeof body.path !== 'string' || !body.path)
          return c.json({ error: 'URL とクローン先を指定してください' }, 400)
        return { url: body.url.trim(), path: body.path }
      }),
      async (c) => {
        const { url, path } = c.req.valid('json')
        const error = await cloneProject(dir, url, path)
        if (error) return c.json({ error }, 400)
        return c.json(projectList(dir), 201)
      },
    )
    .post(
      '/projects/init',
      validator('json', (body: { path: string }, c) => {
        if (typeof body?.path !== 'string' || !body.path)
          return c.json({ error: '初期化するフォルダーを指定してください' }, 400)
        return { path: body.path }
      }),
      (c) => {
        const error = initializeProject(dir, c.req.valid('json').path)
        if (error) return c.json({ error }, 400)
        return c.json(projectList(dir), 201)
      },
    )
    .post(
      '/projects',
      validator('json', (body: { path: string }, c) => {
        if (typeof body?.path !== 'string') return c.json({ error: 'パスを入力してください' }, 400)
        return { path: body.path }
      }),
      (c) => {
        const result = registerProject(dir, c.req.valid('json').path)
        if (result === 'invalid')
          return c.json(
            { error: 'サーバー上の Git リポジトリのルートを絶対パスで指定してください' },
            400,
          )
        if (result === 'duplicate') return c.json({ error: '登録済みのプロジェクトです' }, 409)
        return c.json(projectList(dir), 201)
      },
    )
    .post(
      '/projects/:projectId/agents',
      validator('json', async (body: NewAgent, c) => {
        const name = agentName(body?.name)
        if (!name) return c.json({ error: nameError }, 400)
        if (!Object.hasOwn(providers, body.provider))
          return c.json({ error: 'プロバイダーを選択してください' }, 400)
        const { provider, model, effort, worktreeId, permissionMode, skillsDisabled, delegation } =
          body
        const remoteMcpNames = body.remoteMcpNames ?? []
        if (!Array.isArray(remoteMcpNames))
          return c.json({ error: 'MCP を選び直してください' }, 400)
        if (
          delegation !== undefined &&
          (typeof delegation?.sourceAgentId !== 'string' ||
            typeof delegation.promptId !== 'string' ||
            normalizeDelegationMessage(delegation.message) === undefined ||
            (delegation.trigger !== undefined &&
              (!delegationTriggers.includes(delegation.trigger) || worktreeId === 'new')))
        )
          return c.json({ error: '依頼を選び直してください' }, 400)
        if (permissionMode !== undefined && !isPermissionMode(provider, permissionMode))
          return c.json({ error: '権限モードを選び直してください' }, 400)
        if (
          skillsDisabled !== undefined &&
          (typeof skillsDisabled !== 'boolean' || (skillsDisabled && !canDisableSkills(provider)))
        )
          return c.json({ error: 'スキルの設定を選び直してください' }, 400)
        if (model !== undefined || effort !== undefined) {
          const selected = (await getCatalog())[provider].find((m) => m.id === model)
          if (
            !selected ||
            (selected.efforts.length
              ? !effort || !selected.efforts.includes(effort)
              : effort !== undefined)
          )
            return c.json({ error: 'モデルとエフォートを選び直してください' }, 400)
        }
        return {
          name,
          provider,
          worktreeId,
          model,
          effort,
          permissionMode,
          skillsDisabled,
          remoteMcpNames,
          delegation,
        }
      }),
      async (c) => {
        const projectId = c.req.param('projectId')
        const project = projectList(dir).find((item) => item.id === projectId)
        if (!project) return c.json({ error: 'プロジェクトが見つかりません' }, 404)
        const { remoteMcpNames, delegation, ...input } = c.req.valid('json')
        const remoteMcpServers = readRemoteMcp(dir).filter(({ name }) =>
          remoteMcpNames.includes(name),
        )
        if (remoteMcpServers.length !== remoteMcpNames.length)
          return c.json(
            { error: '選んだ MCP の登録が変わっています。開き直してからお試しください' },
            400,
          )
        const prompt = delegation && findDelegationPrompt(dir, delegation.promptId)
        const message = normalizeDelegationMessage(delegation?.message)
        if (delegation) {
          const { sourceAgentId } = delegation
          if (!prompt)
            return c.json(
              { error: '選んだ依頼が見つかりません。開き直してからお試しください' },
              400,
            )
          if (!project.agents.some(({ id }) => id === sourceAgentId))
            return c.json({ error: '依頼元のエージェントが見つかりません' }, 400)
          if (message && !prompt.acceptsMessage)
            return c.json(
              { error: 'この依頼には追加メッセージを付けられません。開き直してからお試しください' },
              400,
            )
          if (!(await messages.hasConversation(sourceAgentId).catch(() => false)))
            return c.json(
              { error: '依頼元の会話が始まっていません。メッセージを送ってからお試しください' },
              409,
            )
        }
        const newWorktree = input.worktreeId === 'new'
        if (newWorktree) {
          const root = project.worktrees[0]
          if (!root?.available || !project.worktreeBase)
            return c.json({ error: '作成元が見つかりません' }, 400)
          const path = await createWorktree(root.path, project.worktreeBase)
          if (!path)
            return c.json(
              {
                error:
                  'ワークツリーを作成できません。コミットの有無と保存先の権限を確認してください',
              },
              400,
            )
          input.worktreeId = path
        } else if (
          !project.worktrees.some((tree) => tree.id === input.worktreeId && tree.available)
        )
          return c.json({ error: '作業先が見つかりません' }, 400)
        const settings = {
          ...input,
          ...(remoteMcpServers.length ? { remoteMcpServers } : {}),
        }
        const request = delegation &&
          prompt && { sourceAgentId: delegation.sourceAgentId, prompt, message: message ?? '' }
        if (request && delegation.trigger) {
          try {
            const result = await reservations.reserve(
              projectId,
              settings,
              request,
              delegation.trigger,
            )
            if (result === 'reserved') return c.json({ reserved: true as const }, 201)
            return c.json({ error: reservationErrors[result] }, 409)
          } catch (error) {
            console.error(c.req.path, error)
            return c.json({ error: '予約できませんでした。もう一度お試しください' }, 503)
          }
        }
        const { agent, delegated } = await launch(projectId, settings, {
          newWorktree,
          delegation: request,
        })
        return c.json({ ...agent, delegated }, 201)
      },
    )
    .put('/projects/:projectId/agents/order', orderValidator, (c) => {
      const { ids } = c.req.valid('json')
      if (!reorderAgents(dir, c.req.param('projectId'), ids))
        return c.json(
          { error: 'エージェントの一覧が変わっています。再読み込みしてからお試しください' },
          409,
        )
      return c.json({ ids }, 200)
    })
    .patch(
      '/projects/:projectId/agents/:agentId',
      validator('json', (body: { name: string }, c) => {
        const name = agentName(body?.name)
        if (!name) return c.json({ error: nameError }, 400)
        return { name }
      }),
      (c) => {
        const { projectId, agentId } = c.req.param()
        const project = projectList(dir).find((item) => item.id === projectId)
        if (!project?.agents.some((agent) => agent.id === agentId))
          return c.json({ error: 'エージェントが見つかりません' }, 404)
        const { name } = c.req.valid('json')
        const names = readNames(dir)
        names[projectId + '/' + agentId] = name
        writeSettings(dir + '/agent-names.json', names)
        return c.json({ name }, 200)
      },
    )
    .put(
      '/agents/:id/notifications',
      validator('json', (body: { enabled: boolean }, c) =>
        typeof body?.enabled === 'boolean'
          ? { enabled: body.enabled }
          : c.json({ error: '設定を確認してください' }, 400),
      ),
      (c) => {
        if (!setAgentNotifications(dir, c.req.param('id'), c.req.valid('json').enabled))
          return c.json({ error: 'エージェントが見つかりません' }, 404)
        return c.json({ ok: true }, 200)
      },
    )
    .get('/agents/:id/worktree-branch', (c) => {
      const info = agentWorktreeBranch(dir, c.req.param('id'))
      if (!info) return c.json({ error: 'エージェントが見つかりません' }, 404)
      return c.json(info, 200)
    })
    .post(
      '/agents/:id/close',
      validator(
        'json',
        (
          body: {
            confirmed?: string
            deleteWorktree?: string
            deleteBranch?: string
            forceDeleteBranch?: boolean
            sharingAgentIds?: string[]
          },
          c,
        ) => {
          if (!body || typeof body !== 'object')
            return c.json({ error: '操作を確認してください' }, 400)
          if (
            body.deleteBranch !== undefined &&
            (typeof body.deleteBranch !== 'string' ||
              !body.deleteBranch ||
              body.deleteWorktree === undefined)
          )
            return c.json({ error: '削除するブランチを確認してください' }, 400)
          if (body.forceDeleteBranch !== undefined && typeof body.forceDeleteBranch !== 'boolean')
            return c.json({ error: '操作を確認してください' }, 400)
          if (
            body.sharingAgentIds !== undefined &&
            (!Array.isArray(body.sharingAgentIds) || body.deleteWorktree === undefined)
          )
            return c.json({ error: '終了するエージェントを確認してください' }, 400)
          return body
        },
      ),
      async (c) => {
        const id = c.req.param('id')
        const agent = findTarget(dir, id)
        if (!agent) return c.json({ error: 'エージェントが見つかりません' }, 404)
        const {
          confirmed,
          deleteWorktree,
          deleteBranch,
          forceDeleteBranch,
          sharingAgentIds = [],
        } = c.req.valid('json')
        const root = () => removableWorktreeRoot(dir, id, agent.cwd)
        const sharingAgents = deleteWorktree === undefined ? [] : agentsSharingWorktree(dir, id)
        const sharingAgentsChanged = () => {
          const current = agentsSharingWorktree(dir, id).map((item) => item.id)
          return new Set(current).symmetricDifference(new Set(sharingAgentIds)).size > 0
        }
        let branchPlan: { root: string; targets: string[] } | undefined
        if (deleteWorktree !== undefined) {
          if (deleteWorktree !== agent.cwd || !root())
            return c.json({ error: 'メインの作業先は削除できません' }, 409)
          if (sharingAgentsChanged())
            return c.json(
              {
                error:
                  'このワークツリーを使うエージェントが変わりました。画面を再読み込みしてからお試しください',
              },
              409,
            )
          if (!(await isClean(agent.cwd)))
            return c.json(
              {
                error:
                  '作業先の状態を確認してください。未コミットの変更や未追跡ファイルがある場合は削除できません',
              },
              409,
            )
          if (deleteBranch !== undefined) {
            const prepared = prepareAgentBranchDeletion(
              dir,
              id,
              agent.cwd,
              deleteBranch,
              !!forceDeleteBranch,
            )
            if ('error' in prepared) return c.json({ error: prepared.error }, 409)
            branchPlan = prepared
          }
        }
        const targets = [agent, ...sharingAgents.flatMap((item) => findTarget(dir, item.id) ?? [])]
        const targetIds = targets.map((target) => target.id)
        if (targetIds.some((targetId) => closing.has(targetId) || isRestarting(targetId)))
          return c.json({ error: '処理中です' }, 409)
        for (const targetId of targetIds) closing.add(targetId)
        try {
          const statuses = sharingAgents.length
            ? await getAgentStatuses(
                savedAgents(dir).filter((item) => targetIds.includes(item.id)),
                dir,
              )
            : {}
          const states = Object.values(statuses).map(({ state }) => state)
          const warning = ['blocked', 'working'].find((state) => states.includes(state))
          if (warning && confirmed !== warning && confirmed !== 'blocked')
            return c.json({ warning }, 409)
          for (const target of targets) {
            const result = await close(target, statuses[target.id]?.state ?? confirmed ?? '')
            if (result.warning) return c.json({ warning: result.warning }, 409)
          }
          if (deleteWorktree !== undefined) {
            const path = root()
            if (!path || sharingAgentsChanged() || !removeWorktree(path, agent.cwd))
              return c.json(
                {
                  error:
                    'ワークツリーを削除できませんでした。使用状況やロック、変更内容を確認してください',
                },
                409,
              )
          }
          for (const targetId of targetIds) removeAgent(dir, targetId)
          let branchError: string | undefined
          if (deleteBranch !== undefined && branchPlan) {
            const removed = deleteLocalBranch(branchPlan.root, deleteBranch, {
              force: !!forceDeleteBranch,
              targets: branchPlan.targets,
            })
            if (!removed)
              branchError = 'ワークツリーは削除しましたが、ブランチを削除できませんでした'
          }
          return c.json(
            branchError
              ? { projects: projectList(dir), branchError }
              : { projects: projectList(dir) },
            200,
          )
        } catch (error) {
          console.error(c.req.path, error)
          return c.json({ error: 'エージェントを閉じられませんでした' }, 503)
        } finally {
          for (const targetId of targetIds) closing.delete(targetId)
        }
      },
    )
    .post('/agents/:id/start', async (c) => {
      const id = c.req.param('id')
      const agent = findTarget(dir, id)
      if (!agent) return c.json({ error: 'エージェントが見つかりません' }, 404)
      if (closing.has(id) || isRestarting(id)) return c.json({ error: '処理中です' }, 409)
      try {
        const start = open(agent, undefined, dir)
        events.changed()
        const address = await start
        startFirstAgyConversation(dir, events, agent, address)
        return c.json({ ok: true }, 200)
      } catch (error) {
        console.error(c.req.path, error)
        const reason =
          error instanceof NotInstalledError ? error.message : 'エージェントを起動できませんでした'
        return c.json({ error: reason }, 503)
      } finally {
        events.changed()
      }
    })
    .post('/agents/:id/restart', async (c) => {
      const id = c.req.param('id')
      const agent = findTarget(dir, id)
      if (!agent) return c.json({ error: 'エージェントが見つかりません' }, 404)
      if (closing.has(id)) return c.json({ error: '処理中です' }, 409)
      try {
        const result = restart(agent, undefined, dir)
        events.changed()
        if ((await result) === 'busy')
          return c.json({ error: '作業中・入力待ち・起動中のエージェントは再起動できません' }, 409)
        return c.json({ ok: true }, 200)
      } catch (error) {
        console.error(c.req.path, error)
        const reason =
          error instanceof NotInstalledError
            ? error.message
            : 'エージェントを再起動できませんでした'
        return c.json({ error: reason }, 503)
      } finally {
        events.changed()
      }
    })
    .get('/agents/statuses', (c) => {
      let previous: AgentStatuses | undefined
      return events.subscribe(c.env.session!, c.req.raw.signal, async () => {
        let next: AgentStatuses = {}
        try {
          next = await getAgentStatuses(savedAgents(dir), dir)
        } catch (error) {
          console.error(c.req.path, error)
        }
        if (Object.values(next).some(({ state }) => state === 'starting'))
          events.recheckAfterStartup()
        if (Bun.deepEquals(previous, next)) return
        previous = next
        return next
      })
    })
}
