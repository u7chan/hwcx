import { createWorktree } from './repositories'
import { cloneProject } from './clone'
import { browse } from './directories'
import { writeSettings } from '../settings'
import { registerProject, unregisterProject } from './registry'
import { Hono } from 'hono'
import type { AuthBindings } from '../auth/auth'
import { validator } from 'hono/validator'
import { getCatalog } from '../providers/models'
import { agentStatuses, closeTerminal } from '../terminal/terminal'
import type { Provider } from '../../shared/project'
import { randomBytes } from 'node:crypto'
import { removeAgent, readNames, projectList, savedAgents, targets } from './agents'

export function agentSelector(dir: string, closing: Set<string>) {
  return validator('query', (query: { agentId?: string; cli?: Provider }, c) => {
    const id = query.agentId ?? query.cli ?? 'codex'
    const agent = targets(dir).find((item) => item.id === id)
    if (!agent || closing.has(id) || (query.cli && query.cli !== agent.cli))
      return c.json({ error: '不明なエージェントです' }, 400)
    c.env.target = agent
    return { agentId: id }
  })
}

export function projectRoutes(dir: string, closing: Set<string>, close = closeTerminal) {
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
    .delete('/projects/:projectId', (c) => {
      const id = c.req.param('projectId')
      if (savedAgents(dir).some((agent) => agent.projectId === id))
        return c.json({ error: '登録を解除するには、先にエージェントをすべて閉じてください' }, 409)
      if (!unregisterProject(dir, id)) return c.json({ error: 'プロジェクトが見つかりません' }, 404)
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
      validator(
        'json',
        async (
          body: {
            model?: string
            effort?: string
            provider: Provider
            name: string
            worktreeId: string
          },
          c,
        ) => {
          const name = typeof body?.name === 'string' ? body.name.trim() : ''
          if (!name || name.length > 64 || /[\r\n]/.test(name))
            return c.json({ error: '名前は1〜64文字で入力してください' }, 400)
          if (!['codex', 'claude', 'agy'].includes(body.provider))
            return c.json({ error: 'プロバイダーを選択してください' }, 400)
          const { provider, model, effort, worktreeId } = body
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
          return { name, provider, worktreeId, model, effort }
        },
      ),
      async (c) => {
        const projectId = c.req.param('projectId')
        const project = projectList(dir).find((item) => item.id === projectId)
        if (!project) return c.json({ error: 'プロジェクトが見つかりません' }, 404)
        const input = c.req.valid('json')
        if (input.worktreeId === 'new') {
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
        const agent = { ...input, id: randomBytes(12).toString('hex'), terminal: true }
        writeSettings(dir + '/agents.json', [...savedAgents(dir), { ...agent, projectId }])
        return c.json(agent, 201)
      },
    )
    .patch(
      '/projects/:projectId/agents/:agentId',
      validator('json', (body: { name: string }, c) => {
        const name = typeof body?.name === 'string' ? body.name.trim() : ''
        if (!name || name.length > 64 || /[\r\n]/.test(name))
          return c.json({ error: '名前は1〜64文字で入力してください' }, 400)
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
    .post(
      '/agents/:id/close',
      validator('json', (body: { confirmed?: string; deleteWorktree?: string }, c) => {
        if (!body || typeof body !== 'object')
          return c.json({ error: '操作を確認してください' }, 400)
        return body
      }),
      async (c) => {
        const id = c.req.param('id')
        const agent = targets(dir).find((item) => item.id === id)
        if (!agent) return c.json({ error: 'エージェントが見つかりません' }, 404)
        const { confirmed, deleteWorktree } = c.req.valid('json')
        const root = () =>
          projectList(dir).find(
            (project) =>
              project.agents.some((a) => a.id === id && a.worktreeId === agent.cwd) &&
              project.worktrees.some(
                (tree) => tree.id !== 'main' && tree.path === agent.cwd && tree.available,
              ) &&
              !project.agents.some((a) => a.id !== id && a.worktreeId === agent.cwd),
          )?.worktrees[0]?.path
        if (deleteWorktree !== undefined) {
          if (deleteWorktree !== agent.cwd || !root())
            return c.json(
              { error: 'メインの作業先や他のエージェントが使用中のワークツリーは削除できません' },
              409,
            )
          const status = Bun.spawnSync(
            [
              'git',
              '-C',
              agent.cwd,
              'status',
              '--porcelain',
              '--untracked-files=normal',
              '--ignore-submodules=none',
            ],
            { stderr: 'ignore' },
          )
          if (!status.success || status.stdout.length)
            return c.json(
              {
                error:
                  '作業先の状態を確認してください。未コミットの変更や未追跡ファイルがある場合は削除できません',
              },
              409,
            )
        }
        if (closing.has(id)) return c.json({ error: '処理中です' }, 409)
        closing.add(id)
        try {
          const result = await close(agent, confirmed ?? '')
          if (result.warning) return c.json({ warning: result.warning }, 409)
          if (deleteWorktree !== undefined) {
            const path = root()
            if (
              !path ||
              !Bun.spawnSync(['git', '-C', path, 'worktree', 'remove', '--', agent.cwd], {
                stderr: 'ignore',
              }).success
            )
              return c.json(
                {
                  error:
                    'ワークツリーを削除できませんでした。使用状況やロック、変更内容を確認してください',
                },
                409,
              )
          }
          removeAgent(dir, id)
          return c.json({ projects: projectList(dir) }, 200)
        } catch {
          return c.json({ error: 'エージェントを閉じられませんでした' }, 503)
        } finally {
          closing.delete(id)
        }
      },
    )
    .get('/sandbox/statuses', async (c) => {
      try {
        return c.json(await agentStatuses(savedAgents(dir)), 200)
      } catch {
        return c.json({ error: 'エージェントの状態を取得できません' }, 503)
      }
    })
}
