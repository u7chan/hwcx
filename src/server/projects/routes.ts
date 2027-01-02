import { agentWorktreeBranch, cleanupProject, projectCleanupInfo } from './cleanup'
import { closeAgent, type CloseRequest } from './close-agent'
import { fetchOriginBranch, syncProject } from './sync'
import { createWorktree, uncommittedChanges } from './repositories'
import { cloneProject } from './clone'
import { initializeProject } from './initialize'
import { browse } from './directories'
import { orderValidator } from '../order'
import { writeSettings } from '../settings'
import { readRemoteMcp } from '../mcp/remote-registry'
import {
  addFavoritePath,
  isRegisteredProject,
  registerProject,
  projectCheckout,
  readFavoritePaths,
  removeFavoritePaths,
  reorderProjects,
  unregisterProject,
} from './registry'
import { Hono } from 'hono'
import type { AuthBindings } from '../auth/auth'
import { forgetProjectChoices } from '../app-settings/last-choices'
import { forgetProjectVariables } from '../environment/variables'
import { validator } from 'hono/validator'
import { isLaunchablePermissionMode } from '../providers/commands'
import { offersModel, type getCatalog } from '../providers/models'
import type { SlashItems } from '../conversation/slash-items'
import type { readConversation } from '../conversation/history'
import { currentSettings } from './current-settings'
import { providers } from '../providers/providers'
import {
  agentStatuses,
  closeTerminal,
  isRestarting,
  isStartingTerminal,
  openTerminal,
  restartTerminal,
} from '../terminal/terminal'
import { NotInstalledError } from '../terminal/installation'
import { requireIsolation } from '../isolation/container'
import { IsolationError } from '../isolation/isolation-error'
import type { HistoryEvents } from '../conversation/events'
import type { SelfRestart } from '../self-restart/self-restart'
import {
  canDisableSkills,
  isInactive,
  isPermissionMode,
  type AgentSettings,
  type AgentStatuses,
  type NewAgent,
  type Provider,
  type RestartedAgents,
} from '../../shared/project'
import {
  updateAgent,
  reorderAgents,
  readNames,
  projectList,
  savedAgents,
  setAgentNotifications,
  setCompactionPostponed,
  findClosableTarget,
  findTarget,
  type Target,
  findWorktreeWorkspace,
} from './agents'
import { startFirstAgyConversation, type Launch } from './launch'
import { removeAgentSession } from './sessions'
import type { AgentMessages } from '../messaging/messages'
import {
  findDelegationPrompt,
  normalizeDelegationMessage,
  normalizeSourceMessage,
} from '../messaging/delegation-prompts'
import { isShellCommand } from '../../shared/shell-command'
import { isSlashCommand } from '../../shared/slash-command'
import type { DelegationReservations } from '../messaging/delegation-reservations'
import { delegationTriggers } from '../../shared/delegation'

const reservationErrors = {
  sourceClosed: '依頼元のエージェントが終了したか、処理中です。一覧を確認してください',
  exists: 'この会話にはすでに依頼の予約があります。取り消してからお試しください',
  noConversation: '依頼元の会話が始まっていません。メッセージを送ってからお試しください',
  changed: '予約の途中で作業が進みました。もう一度お試しください',
  notGitHub: 'GitHub のリポジトリではないため、PR を待つ予約はできません',
}

function knownFailureReason(error: unknown) {
  if (error instanceof NotInstalledError || error instanceof IsolationError) return error.message
}

const nameError = '名前は1〜64文字で入力してください'

function agentName(value: unknown) {
  const name = typeof value === 'string' ? value.trim() : ''
  if (name && name.length <= 64 && !/[\r\n]/.test(name)) return name
}

function isWorkspacePath(path: unknown): path is string {
  return (
    typeof path === 'string' &&
    !!path &&
    !path.startsWith('/') &&
    !path.split('/').includes('..') &&
    !/\p{Cc}/u.test(path)
  )
}

const permissionModeError = '権限モードを選び直してください'
const skillsError = 'スキルの設定を選び直してください'
const modelError = 'モデルとエフォートを選び直してください'
const remoteMcpChangedError = '選んだ MCP の登録が変わっています。開き直してからお試しください'

export function agentSelector(dir: string, closing: Set<string>) {
  return validator('query', (query: { agentId?: string }, c) => {
    const id = query.agentId ?? ''
    const agent = findTarget(dir, id)
    if (!agent || closing.has(id)) return c.json({ error: '不明なエージェントです' }, 400)
    if (
      agent.paused &&
      ((c.req.method !== 'GET' && c.req.method !== 'DELETE') || c.req.path.endsWith('/terminal'))
    )
      return c.json({ error: 'エージェントは停止中です' }, 409)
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
        c.env.workspace = {
          cwd: agent.cwd,
          agentId,
          cli: agent.cli,
          isolation: agent.isolation,
        }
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
    readStatusUpdate,
    selfRestart,
    messages,
    launch,
    reservations,
    readCatalog,
    slashItems,
    getHistory,
  }: {
    readCatalog: typeof getCatalog
    slashItems: Pick<SlashItems, 'forget'>
    getHistory: typeof readConversation
    open: typeof openTerminal
    close: typeof closeTerminal
    restart: typeof restartTerminal
    events: HistoryEvents
    getAgentStatuses: typeof agentStatuses
    readStatusUpdate: () => Promise<AgentStatuses>
    selfRestart: SelfRestart
    messages: Pick<AgentMessages, 'currentSession'>
    launch: Launch
    reservations: Pick<
      DelegationReservations,
      'reserve' | 'sendNow' | 'waitingTriggers' | 'delegatingAgentIds'
    >
  },
) {
  async function isOffered(provider: Provider, model?: string, effort?: string) {
    return (
      offersModel(await readCatalog({ allowExpired: true }), provider, model, effort) ||
      offersModel(await readCatalog(), provider, model, effort)
    )
  }

  async function readCurrentSettings(agent: Target, path: string) {
    const [conversation, catalog] = await Promise.all([
      getHistory(agent).catch((error) => {
        console.error(path, error)
        return null
      }),
      readCatalog({ allowExpired: true }),
    ])
    const live = conversation && typeof conversation === 'object' ? conversation : undefined
    return currentSettings(agent, live?.modelInfo ?? null, live?.screenSettings, catalog)
  }

  function enabledRemoteMcp() {
    return readRemoteMcp(dir)
      .filter(({ enabled }) => enabled)
      .map(({ name, url }) => ({ name, url }))
  }

  async function restartAgent(agent: Target, updateSettings?: () => Target) {
    if (agent.paused) return { error: 'エージェントは停止中です', status: 409 } as const
    if (closing.has(agent.id)) return { error: '処理中です', status: 409 } as const
    try {
      if (agent.isolation) requireIsolation(dir, agent.cli)
      const result = restart(agent, undefined, dir, updateSettings)
      events.changed()
      const restarted = await result
      if (restarted === 'busy')
        return {
          error: '作業中・入力待ち・起動中のエージェントは再起動できません',
          status: 409,
        } as const
      slashItems.forget(agent)
      if (agent.cli === 'agy' && !restarted.resumed) {
        removeAgentSession(dir, agent.id)
        startFirstAgyConversation(dir, events, agent, restarted.address)
      }
    } catch (error) {
      console.error('restart', agent.id, error)
      const reason = knownFailureReason(error) ?? 'エージェントを再起動できませんでした'
      return { error: reason, status: 503 } as const
    } finally {
      events.changed()
    }
  }

  async function restartRunningAgents() {
    const result: RestartedAgents = { restarted: [], skipped: [], failed: [] }
    for (const saved of savedAgents(dir)) {
      const { id } = saved
      const status = (await getAgentStatuses([saved], dir))[id]
      const agent = findTarget(dir, id)
      if (!agent || agent.paused || status?.state === 'stopped') continue
      if (!isInactive(status) || reservations.delegatingAgentIds().has(id)) {
        result.skipped.push(id)
        continue
      }
      const failure = await restartAgent(agent)
      if (!failure) result.restarted.push(id)
      else if (failure.status === 409) result.skipped.push(id)
      else result.failed.push(id)
    }
    return result
  }

  let restartingAll = false
  return new Hono<{ Bindings: AuthBindings }>()
    .get('/models', async (c) => c.json(await readCatalog()))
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
            action: 'auto' | 'fetch' | 'fetchAfterRemoval' | 'pull' | 'switch'
            worktreeId?: string
            branch?: string
          },
          c,
        ) => {
          if (!['auto', 'fetch', 'fetchAfterRemoval', 'pull', 'switch'].includes(body?.action))
            return c.json({ error: '不明な Git 操作です' }, 400)
          return body
        },
      ),
      async (c) => {
        const { action, worktreeId, branch } = c.req.valid('json')
        const projectId = c.req.param('projectId')
        const result = await syncProject(dir, projectId, action, worktreeId, branch)
        if ('error' in result) return c.json({ error: result.error }, 200)
        const { headMoved, ...state } = result
        const restarting = headMoved && selfRestart.startAfterPull(projectId, worktreeId)
        return c.json({ ...state, restarting }, 200)
      },
    )
    .get('/projects/:projectId/favorite-paths', (c) => {
      const paths = readFavoritePaths(dir, c.req.param('projectId'))
      if (!paths) return c.json({ error: 'プロジェクトが見つかりません' }, 404)
      return c.json(paths, 200)
    })
    .post(
      '/projects/:projectId/favorite-paths',
      validator('json', (body: { path: string }, c) =>
        isWorkspacePath(body?.path)
          ? { path: body.path }
          : c.json({ error: 'プロジェクト内のパスを指定してください' }, 400),
      ),
      (c) => {
        const paths = addFavoritePath(dir, c.req.param('projectId'), c.req.valid('json').path)
        if (!paths) return c.json({ error: 'プロジェクトが見つかりません' }, 404)
        return c.json(paths, 200)
      },
    )
    .post(
      '/projects/:projectId/favorite-paths/remove',
      validator('json', (body: { paths: string[] }, c) =>
        Array.isArray(body?.paths) && body.paths.length
          ? { paths: body.paths }
          : c.json({ error: '外すパスを選択してください' }, 400),
      ),
      (c) => {
        const paths = removeFavoritePaths(dir, c.req.param('projectId'), c.req.valid('json').paths)
        if (!paths) return c.json({ error: 'プロジェクトが見つかりません' }, 404)
        return c.json(paths, 200)
      },
    )
    .delete('/projects/:projectId', (c) => {
      const id = c.req.param('projectId')
      if (savedAgents(dir).some((agent) => agent.projectId === id))
        return c.json({ error: '登録を解除するには、先にエージェントをすべて閉じてください' }, 409)
      if (!unregisterProject(dir, id)) return c.json({ error: 'プロジェクトが見つかりません' }, 404)
      forgetProjectChoices(dir, id)
      forgetProjectVariables(dir, id)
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
        const {
          provider,
          model,
          effort,
          worktreeId,
          permissionMode,
          skillsDisabled,
          compactionPostponed,
          delegation,
          sourceAgentId,
        } = body
        const remoteMcpNames = body.remoteMcpNames ?? []
        if (!Array.isArray(remoteMcpNames))
          return c.json({ error: 'MCP を選び直してください' }, 400)
        if (
          delegation !== undefined &&
          (typeof delegation?.sourceAgentId !== 'string' ||
            typeof delegation.promptId !== 'string' ||
            normalizeDelegationMessage(delegation.message) === undefined ||
            normalizeSourceMessage(delegation.sourceMessage) === undefined ||
            worktreeId === 'new' ||
            (delegation.trigger !== undefined && !delegationTriggers.includes(delegation.trigger)))
        )
          return c.json({ error: '依頼を選び直してください' }, 400)
        if (sourceAgentId !== undefined && typeof sourceAgentId !== 'string')
          return c.json({ error: '追加元のエージェントを確認してください' }, 400)
        if (permissionMode !== undefined && !isPermissionMode(provider, permissionMode))
          return c.json({ error: permissionModeError }, 400)
        if (
          skillsDisabled !== undefined &&
          (typeof skillsDisabled !== 'boolean' || (skillsDisabled && !canDisableSkills(provider)))
        )
          return c.json({ error: skillsError }, 400)
        if (compactionPostponed !== undefined && typeof compactionPostponed !== 'boolean')
          return c.json({ error: '自動圧縮の設定を選び直してください' }, 400)
        if (model !== undefined || effort !== undefined) {
          if (!(await isOffered(provider, model, effort))) return c.json({ error: modelError }, 400)
        }
        return {
          name,
          provider,
          worktreeId,
          model,
          effort,
          permissionMode,
          skillsDisabled,
          compactionPostponed,
          remoteMcpNames,
          delegation,
          sourceAgentId,
        }
      }),
      async (c) => {
        const projectId = c.req.param('projectId')
        const project = projectCheckout(dir, projectId)
        if (!project) return c.json({ error: 'プロジェクトが見つかりません' }, 404)
        const agents = savedAgents(dir).filter((agent) => agent.projectId === projectId)
        const { remoteMcpNames, delegation, sourceAgentId, ...input } = c.req.valid('json')
        const remoteMcpServers = enabledRemoteMcp().filter(({ name }) =>
          remoteMcpNames.includes(name),
        )
        if (remoteMcpServers.length !== remoteMcpNames.length)
          return c.json({ error: remoteMcpChangedError }, 400)
        const prompt = delegation && findDelegationPrompt(dir, delegation.promptId)
        const message = normalizeDelegationMessage(delegation?.message)
        const sourceMessage = normalizeSourceMessage(delegation?.sourceMessage) ?? ''
        const sourceId = delegation?.sourceAgentId ?? sourceAgentId
        if (sourceId && agents.some((agent) => agent.id === sourceId && agent.paused))
          return c.json({ error: '依頼元のエージェントは停止中です' }, 409)
        let sourceSession: string | undefined
        if (delegation) {
          const { sourceAgentId } = delegation
          if (!prompt)
            return c.json(
              { error: '選んだ依頼が見つかりません。開き直してからお試しください' },
              400,
            )
          const source = agents.find(({ id, isolation }) => id === sourceAgentId && !isolation)
          if (!source) return c.json({ error: '依頼元のエージェントが見つかりません' }, 400)
          if (isShellCommand(source.provider, sourceMessage) || isSlashCommand(sourceMessage))
            return c.json({ error: 'コマンドは伝言にできません' }, 400)
          if (message && !prompt.acceptsMessage)
            return c.json(
              { error: 'この依頼には追加メッセージを付けられません。開き直してからお試しください' },
              400,
            )
          sourceSession = await messages.currentSession(sourceAgentId).catch(() => undefined)
          if (!sourceSession)
            return c.json(
              { error: '依頼元の会話が始まっていません。メッセージを送ってからお試しください' },
              409,
            )
        }
        if (
          sourceAgentId !== undefined &&
          !agents.some(
            ({ id, isolation, worktreeId }) =>
              id === sourceAgentId && !isolation && worktreeId === input.worktreeId,
          )
        )
          return c.json({ error: '追加元のエージェントが見つかりません' }, 400)
        let outdatedBase: string | undefined
        if (input.worktreeId === 'new') {
          const root = project.worktrees[0]
          if (!root?.available || !project.worktreeBase)
            return c.json({ error: '作成元が見つかりません' }, 400)
          const originBranch = project.worktreeBase.match(/^origin\/(.+)$/)?.[1]
          if (originBranch && !(await fetchOriginBranch(root.path, originBranch)))
            outdatedBase = project.worktreeBase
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
          ...(delegation && prompt
            ? { delegatedFrom: { agentId: delegation.sourceAgentId, promptName: prompt.name } }
            : sourceAgentId !== undefined
              ? { delegatedFrom: { agentId: sourceAgentId } }
              : {}),
        }
        const request = delegation &&
          prompt && {
            sourceAgentId: delegation.sourceAgentId,
            sourceSession,
            prompt,
            message: message ?? '',
            sourceMessage,
          }
        if (request) {
          try {
            if (!delegation.trigger) {
              const result = reservations.sendNow(projectId, settings, request)
              if (result === 'sourceClosed')
                return c.json({ error: reservationErrors[result] }, 409)
              return c.json({ accepted: true as const }, 201)
            }
            const result = await reservations.reserve(
              projectId,
              settings,
              request,
              delegation.trigger,
            )
            if (result === 'reserved') return c.json({ accepted: true as const }, 201)
            return c.json({ error: reservationErrors[result] }, 409)
          } catch (error) {
            console.error(c.req.path, error)
            return c.json({ error: '依頼を受け付けられませんでした。もう一度お試しください' }, 503)
          }
        }
        const { agent } = await launch(projectId, settings)
        return c.json({ ...agent, outdatedBase }, 201)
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
        if (
          !isRegisteredProject(dir, projectId) ||
          !savedAgents(dir).some((agent) => agent.projectId === projectId && agent.id === agentId)
        )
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
    .get('/agents/:id/worktree-changes', async (c) => {
      const agent = findTarget(dir, c.req.param('id'))
      if (!agent) return c.json({ error: 'エージェントが見つかりません' }, 404)
      const changes = await uncommittedChanges(agent.cwd)
      if (!changes) return c.json({ error: '作業先の状態を確認できませんでした' }, 503)
      return c.json(changes, 200)
    })
    .post(
      '/agents/:id/close',
      validator('json', (body: CloseRequest, c) => {
        if (!body || typeof body !== 'object')
          return c.json({ error: '操作を確認してください' }, 400)
        if (
          body.keepIfActive !== undefined &&
          (typeof body.keepIfActive !== 'boolean' || body.deleteWorktree !== undefined)
        )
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
          body.discardChanges !== undefined &&
          (typeof body.discardChanges !== 'string' || body.deleteWorktree === undefined)
        )
          return c.json({ error: '破棄する変更を確認してください' }, 400)
        if (
          body.sharingAgentIds !== undefined &&
          (!Array.isArray(body.sharingAgentIds) || body.deleteWorktree === undefined)
        )
          return c.json({ error: '終了するエージェントを確認してください' }, 400)
        return body
      }),
      async (c) => {
        const agent = findClosableTarget(dir, c.req.param('id'))
        if (!agent) return c.json({ error: 'エージェントが見つかりません' }, 404)
        try {
          const result = await closeAgent(dir, agent, c.req.valid('json'), {
            closing,
            close,
            getAgentStatuses,
            delegatingAgentIds: () => reservations.delegatingAgentIds(),
          })
          if ('error' in result || 'warning' in result) return c.json(result, 409)
          return c.json(result, 200)
        } catch (error) {
          console.error(c.req.path, error)
          const reason = knownFailureReason(error) ?? 'エージェントを閉じられませんでした'
          return c.json({ error: reason }, 503)
        }
      },
    )
    .post('/agents/:id/pause', async (c) => {
      const id = c.req.param('id')
      const agent = findTarget(dir, id)
      if (!agent) return c.json({ error: 'エージェントが見つかりません' }, 404)
      if (closing.has(id) || isStartingTerminal(id)) return c.json({ error: '処理中です' }, 409)
      closing.add(id)
      try {
        const { warning } = await close(agent, '')
        if (warning) return c.json({ error: '作業中・入力待ちのエージェントは停止できません' }, 409)
        updateAgent(dir, id, { paused: true })
        return c.json({ ok: true }, 200)
      } catch (error) {
        console.error(c.req.path, error)
        return c.json({ error: 'エージェントを停止できませんでした' }, 503)
      } finally {
        closing.delete(id)
        events.changed()
      }
    })
    .post('/agents/:id/start', async (c) => {
      const id = c.req.param('id')
      const agent = findTarget(dir, id)
      if (!agent) return c.json({ error: 'エージェントが見つかりません' }, 404)
      if (closing.has(id) || isRestarting(id)) return c.json({ error: '処理中です' }, 409)
      try {
        const start = open(agent, undefined, dir)
        events.changed()
        const address = await start
        if (agent.paused) updateAgent(dir, id, { paused: undefined })
        startFirstAgyConversation(dir, events, agent, address)
        return c.json({ ok: true }, 200)
      } catch (error) {
        console.error(c.req.path, error)
        const reason = knownFailureReason(error) ?? 'エージェントを起動できませんでした'
        return c.json({ error: reason }, 503)
      } finally {
        events.changed()
      }
    })
    .post('/agents/restart', async (c) => {
      if (restartingAll) return c.json({ error: 'すでに再起動しています' }, 409)
      restartingAll = true
      try {
        return c.json(await restartRunningAgents(), 200)
      } catch (error) {
        console.error(c.req.path, error)
        const reason = knownFailureReason(error) ?? 'エージェントを再起動できませんでした'
        return c.json({ error: reason }, 503)
      } finally {
        restartingAll = false
      }
    })
    .post('/agents/:id/restart', async (c) => {
      const agent = findTarget(dir, c.req.param('id'))
      if (!agent) return c.json({ error: 'エージェントが見つかりません' }, 404)
      const failure = await restartAgent(agent)
      if (failure) return c.json({ error: failure.error }, failure.status)
      return c.json({ ok: true }, 200)
    })
    .put(
      '/agents/:id/compaction',
      validator('json', (body: { postponed: boolean }, c) =>
        typeof body?.postponed === 'boolean'
          ? { postponed: body.postponed }
          : c.json({ error: '自動圧縮の設定を選び直してください' }, 400),
      ),
      async (c) => {
        const id = c.req.param('id')
        const { postponed } = c.req.valid('json')
        const agent = findTarget(dir, id)
        if (!agent) return c.json({ error: 'エージェントが見つかりません' }, 404)
        if (agent.isolation)
          return c.json({ error: 'このエージェントでは自動圧縮を切り替えられません' }, 400)
        if (!!agent.compactionPostponed === postponed) return c.json({ ok: true }, 200)
        let saved = false
        const failure = await restartAgent(agent, () => {
          saved = setCompactionPostponed(dir, id, postponed)
          return { ...agent, compactionPostponed: postponed }
        })
        if (failure) {
          const error = saved
            ? '自動圧縮の設定は保存しましたが、起動に失敗しました。' + failure.error
            : failure.error
          return c.json({ error }, failure.status)
        }
        return c.json({ ok: true }, 200)
      },
    )
    .get('/agents/:id/settings', async (c) => {
      const agent = findTarget(dir, c.req.param('id'))
      if (!agent) return c.json({ error: 'エージェントが見つかりません' }, 404)
      return c.json(await readCurrentSettings(agent, c.req.path), 200)
    })
    .put(
      '/agents/:id/settings',
      validator('json', (body: AgentSettings, c) => {
        const { model, effort, permissionMode, skillsDisabled, remoteMcpNames, previous, shown } =
          body ?? {}
        if (
          (model !== undefined && typeof model !== 'string') ||
          (effort !== undefined && typeof effort !== 'string')
        )
          return c.json({ error: modelError }, 400)
        if (typeof skillsDisabled !== 'boolean') return c.json({ error: skillsError }, 400)
        if (
          !Array.isArray(remoteMcpNames) ||
          !remoteMcpNames.every((name) => typeof name === 'string')
        )
          return c.json({ error: 'MCP を選び直してください' }, 400)
        if (!previous || typeof previous !== 'object' || !shown || typeof shown !== 'object')
          return c.json({ error: '画面を開き直してからお試しください' }, 400)
        return { model, effort, permissionMode, skillsDisabled, remoteMcpNames, previous, shown }
      }),
      async (c) => {
        const id = c.req.param('id')
        const { model, effort, permissionMode, skillsDisabled, remoteMcpNames, previous, shown } =
          c.req.valid('json')
        const edited = findTarget(dir, id)
        if (!edited) return c.json({ error: 'エージェントが見つかりません' }, 404)
        if (edited.isolation)
          return c.json({ error: '隔離エージェントの設定は変更できません' }, 400)
        if (
          permissionMode !== edited.permissionMode &&
          !isLaunchablePermissionMode(edited.cli, permissionMode)
        )
          return c.json({ error: permissionModeError }, 400)
        if (skillsDisabled && !canDisableSkills(edited.cli))
          return c.json({ error: skillsError }, 400)
        const modelChanged = model !== previous.model || effort !== previous.effort
        if (modelChanged && !(await isOffered(edited.cli, model, effort)))
          return c.json({ error: modelError }, 400)
        const current = await readCurrentSettings(edited, c.req.path)
        const agent = findTarget(dir, id)
        if (!agent) return c.json({ error: 'エージェントが見つかりません' }, 404)
        if (
          !Bun.deepEquals(current, shown) ||
          agent.model !== previous.model ||
          agent.effort !== previous.effort ||
          agent.permissionMode !== previous.permissionMode ||
          !!agent.skillsDisabled !== !!previous.skillsDisabled ||
          !Bun.deepEquals(agent.remoteMcpServers ?? [], previous.remoteMcpServers ?? [])
        )
          return c.json({ error: '設定が変わっています。開き直してからお試しください' }, 409)
        const enabled = enabledRemoteMcp()
        const chosen = agent.remoteMcpServers ?? []
        const selectable = [
          ...enabled,
          ...chosen.filter(({ name }) => !enabled.some((server) => server.name === name)),
        ]
        const selected = selectable.filter(({ name }) => remoteMcpNames.includes(name))
        if (selected.length !== remoteMcpNames.length)
          return c.json({ error: remoteMcpChangedError }, 400)
        let saved = false
        const failure = await restartAgent(agent, () => {
          const settings = {
            model,
            effort,
            permissionMode,
            skillsDisabled,
            remoteMcpServers: selected.length ? selected : undefined,
          }
          saved = updateAgent(dir, id, settings)
          if (!saved) throw new Error('Agent removed while restarting')
          return { ...agent, ...settings }
        })
        if (failure) {
          const error = saved
            ? '設定は保存しましたが、起動に失敗しました。' + failure.error
            : failure.error
          return c.json({ error }, failure.status)
        }
        return c.json({ ok: true }, 200)
      },
    )
    .get('/agents/statuses', (c) => {
      let previous: AgentStatuses | undefined
      return events.subscribe(c.env.session!, c.req.raw.signal, async () => {
        let next: AgentStatuses = {}
        try {
          next = { ...(await readStatusUpdate()) }
          for (const [id, waitingTrigger] of reservations.waitingTriggers()) {
            if (next[id]) next[id] = { ...next[id], waitingTrigger }
          }
          for (const id of reservations.delegatingAgentIds()) {
            if (next[id]) next[id] = { ...next[id], delegating: true }
          }
          for (const { id, compactionPostponed, isolation, paused } of savedAgents(dir)) {
            if (paused)
              next[id] = {
                ...next[id],
                state: next[id]?.state === 'starting' ? 'starting' : 'stopped',
                paused,
              }
            if (next[id] && isolation && !isolation.agentCreatesFolder)
              next[id] = { ...next[id], isolationFolder: isolation.folder }
            if (next[id] && compactionPostponed) next[id] = { ...next[id], compactionPostponed }
          }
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
