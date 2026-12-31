import { browse } from '../../../src/server/projects/directories'
import { createApi } from '../../../src/server/api'
import { holdGitStatus, seedProject, submit } from '../../helpers'

import {
  displayPath,
  registeredPaths,
  registeredProjects,
  registerProject,
} from '../../../src/server/projects/registry'
import { initializeProject } from '../../../src/server/projects/initialize'
import { findTarget, savedAgents } from '../../../src/server/projects/agents'
import type { Project, UncommittedChanges } from '../../../src/shared/project'
import { expect, test } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import {
  repositoryRoot,
  uncommittedChanges,
  worktrees,
} from '../../../src/server/projects/repositories'

const targets = (dir: string) =>
  savedAgents(dir).flatMap((agent) => findTarget(dir, agent.id) ?? [])

test('registration resolves linked worktrees and tracks branch changes by path', async () => {
  const dir = mkdtempSync(tmpdir() + '/hwcx-git-')
  try {
    const root = dir + '/repo'
    const linked = dir + '/作業 先'
    expect(repositoryRoot(dir)).toBeUndefined()
    expect(repositoryRoot('.')).toBeUndefined()
    await Bun.$`git init -q -b main ${root}`
    expect(repositoryRoot(root)).toBe(root)
    expect(repositoryRoot(root + '/.git')).toBeUndefined()
    await Bun.$`git -C ${root} -c user.name=test -c user.email=test@example.org commit -qm init --allow-empty`
    await Bun.$`git -C ${root} worktree add -q -b feat/test ${linked}`
    expect(repositoryRoot(linked)).toBe(root)
    expect(worktrees(root)[1]).toMatchObject({ id: linked, branch: 'feat/test', available: true })
    await Bun.$`git -C ${linked} checkout -q --detach`
    expect(worktrees(root)[1]).toMatchObject({ id: linked, branch: 'detached HEAD' })
    rmSync(linked, { recursive: true })
    expect(worktrees(root)[1]?.available).toBe(false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('projects can be reordered and the order survives restart', async () => {
  const dir = mkdtempSync(tmpdir() + '/hwcx-project-')
  try {
    const app = createApi(dir)
    const headers = {
      'Content-Type': 'application/json',
      cookie: (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!,
    }
    for (const name of ['a', 'b', 'c']) {
      await Bun.$`git init -q -b main ${dir}/${name}`
      await app.request('/projects', {
        method: 'POST',
        headers,
        body: JSON.stringify({ path: `${dir}/${name}` }),
      })
    }
    const list = async () =>
      ((await (await createApi(dir).request('/projects', { headers })).json()) as Project[]).map(
        (project) => project.name,
      )
    const ids = Object.fromEntries(
      ((await (await app.request('/projects', { headers })).json()) as Project[]).map((project) => [
        project.name,
        project.id,
      ]),
    )
    const reorder = (order: unknown) =>
      app.request('/projects/order', { method: 'PUT', headers, body: JSON.stringify(order) })
    expect((await reorder({ ids: [ids.c, ids.a, ids.b] })).status).toBe(200)
    expect(await list()).toEqual(['c', 'a', 'b'])
    for (const order of [
      { ids: [ids.a, ids.b] },
      { ids: [ids.a, ids.a, ids.b] },
      { ids: [ids.a, ids.b, ids.c, 'removed'] },
    ])
      expect((await reorder(order)).status).toBe(409)
    expect((await reorder({})).status).toBe(400)
    expect(await list()).toEqual(['c', 'a', 'b'])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('agents can be reordered within their project and the order survives restart', async () => {
  const dir = mkdtempSync(tmpdir() + '/hwcx-project-')
  try {
    const app = createApi(dir)
    const headers = {
      'Content-Type': 'application/json',
      cookie: (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!,
    }
    await seedProject(dir)
    const agents = await Bun.file(dir + '/agents.json').json()
    const other = { ...agents[0], id: 'other', projectId: 'elsewhere' }
    await Bun.write(dir + '/agents.json', JSON.stringify([agents[0], other, agents[1], agents[2]]))
    const reorder = (order: unknown) =>
      app.request('/projects/sandbox/agents/order', {
        method: 'PUT',
        headers,
        body: JSON.stringify(order),
      })
    const list = async () =>
      (
        (await (await createApi(dir).request('/projects', { headers })).json()) as Project[]
      )[0]!.agents.map((agent) => agent.id)
    expect((await reorder({ ids: ['agy', 'codex', 'claude'] })).status).toBe(200)
    expect(await list()).toEqual(['agy', 'codex', 'claude'])
    for (const ids of [
      ['agy', 'codex'],
      ['agy', 'agy', 'codex'],
      ['agy', 'codex', 'other'],
      ['agy', 'codex', 'claude', 'removed'],
    ])
      expect((await reorder({ ids })).status).toBe(409)
    expect((await reorder({})).status).toBe(400)
    expect(await list()).toEqual(['agy', 'codex', 'claude'])
    expect(await Bun.file(dir + '/agents.json').json()).toContainEqual(other)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('only authenticated users can register a repository and registrations survive restart', async () => {
  const dir = mkdtempSync(tmpdir() + '/hwcx-project-')
  try {
    const app = createApi(dir)
    const root = dir + '/repo'
    await Bun.$`git init -q -b main ${root}`
    const headers = { 'Content-Type': 'application/json', cookie: '' }
    const add = (path: unknown) =>
      app.request('/projects', { method: 'POST', headers, body: JSON.stringify({ path }) })
    expect((await add(root)).status).toBe(401)
    headers.cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
    for (const path of [null, dir, root + '/missing', 'relative'])
      expect((await add(path)).status).toBe(400)
    expect(await (await app.request('/projects', { headers })).json()).toEqual([])
    const result = await add(root)
    expect(result.status).toBe(201)
    const project = (await result.json()).at(-1)
    expect(project).toMatchObject({
      name: 'repo',
      worktrees: [{ branch: 'main', path: root, available: true }],
    })
    expect((await add(root + '/.')).status).toBe(409)
    const list = async () => (await createApi(dir).request('/projects', { headers })).json()
    expect(await list()).toContainEqual(project)
    const url = '/projects/' + project.id
    const remove = () => app.request(url, { method: 'DELETE', headers })
    expect((await app.request(url, { method: 'DELETE' })).status).toBe(401)
    expect(await (await remove()).json()).toEqual([])
    expect(await list()).toEqual([])
    expect((await remove()).status).toBe(404)
    expect(repositoryRoot(root)).toBe(root)
    const restored = (await (await add(root)).json()).at(-1)
    rmSync(root, { recursive: true })
    expect(await list()).toContainEqual({ ...restored, worktrees: [] })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('directory picker marks repositories and blocks traversal outside home', async () => {
  const dir = mkdtempSync(tmpdir() + '/hwcx-picker-')
  try {
    const root = dir + '/demo'
    await Bun.$`git init -q -b main ${root}`
    symlinkSync(tmpdir(), dir + '/outside')
    for (const name of ['.config', 'apps', '.agents']) mkdirSync(dir + '/' + name)
    expect(browse(dir, '', dir)?.entries).toEqual([
      { name: 'apps', status: 'folder' },
      { name: 'demo', status: 'git' },
      { name: '.agents', status: 'folder' },
      { name: '.config', status: 'folder' },
    ])
    const url = 'git@github.com:team/demo.git'
    await Bun.$`git -C ${root} remote add origin ${url}`
    expect(browse(dir, '', dir)?.entries).toContainEqual({ name: 'demo', status: 'remote' })
    expect(browse(dir, root, dir)?.status).toBe('remote')
    registerProject(dir, root)
    expect(registeredProjects(dir)[0]?.repository).toEqual({ kind: 'remote', url })
    expect(browse(dir, root, dir)?.status).toBe('registered')
    expect(browse(dir, dir + '/..', dir)).toBeUndefined()
    expect(browse(dir, dir + '/outside', dir)).toBeUndefined()
    expect((await createApi(dir).request('/directories')).status).toBe(401)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('plain folders can be initialized and registered except the home root and folders inside a repository', async () => {
  const dir = mkdtempSync(tmpdir() + '/hwcx-init-')
  try {
    const repo = dir + '/repo'
    await Bun.$`git init -q -b main ${repo}`
    mkdirSync(repo + '/nested')
    mkdirSync(dir + '/fresh')
    expect(browse(dir, '', dir)?.initializable).toBe(false)
    expect(browse(dir, repo, dir)?.initializable).toBe(false)
    expect(browse(dir, repo + '/nested', dir)?.initializable).toBe(false)
    expect(browse(dir, dir + '/fresh', dir)?.initializable).toBe(true)
    expect(initializeProject(dir, dir, dir)).not.toBe('')
    expect(initializeProject(dir, repo + '/nested', dir)).not.toBe('')
    expect(initializeProject(dir, dir + '/fresh', dir)).toBe('')
    expect(registeredPaths(dir)).toEqual([dir + '/fresh'])
    expect(browse(dir, dir + '/fresh', dir)?.status).toBe('registered')
    const app = createApi(dir)
    const init = () =>
      app.request('/projects/init', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: dir + '/fresh' }),
      })
    expect((await init()).status).toBe(401)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('local paths under home are shown relative to ~', () => {
  expect(displayPath('/home/me/workspace/demo', '/home/me')).toBe('~/workspace/demo')
  expect(displayPath('/home/me', '/home/me')).toBe('~')
  expect(displayPath('/home/meow/demo', '/home/me')).toBe('/home/meow/demo')
  expect(displayPath('/srv/demo', '/home/me')).toBe('/srv/demo')
})

test('clone requires authentication and rejects invalid URLs and destinations before connecting', async () => {
  const dir = mkdtempSync(tmpdir() + '/hwcx-clone-')
  try {
    const app = createApi(dir)
    const headers = { 'Content-Type': 'application/json', cookie: '' }
    const clone = (url: string, path: string) =>
      app.request('/projects/clone', {
        method: 'POST',
        headers,
        body: JSON.stringify({ url, path }),
      })
    const url = 'https://example.org/team/demo.git'
    expect((await clone(url, '/')).status).toBe(401)
    headers.cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
    expect((await clone('file:///repo', dir)).status).toBe(400)
    expect((await clone(url, dir + '/missing')).status).toBe(400)
    expect((await clone(url, '')).status).toBe(400)
    expect(await (await app.request('/projects', { headers })).json()).toEqual([])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('new agents get separate branches from the default ref and run in their own worktrees', async () => {
  const dir = mkdtempSync(tmpdir() + '/hwcx-new-tree-')
  try {
    const root = dir + '/repo'
    await Bun.$`git init -q -b main ${root}`
    registerProject(dir, root)
    const app = createApi(dir, { open: async () => 't1' })
    const cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
    const project = () => registeredProjects(dir)[0]!
    const create = () =>
      app.request('/projects/' + project().id + '/agents', {
        method: 'POST',
        headers: { cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Codex', provider: 'codex', worktreeId: 'new' }),
      })
    expect((await create()).status).toBe(400)
    expect(targets(dir)).toEqual([])
    await Bun.$`git -C ${root} -c user.name=test -c user.email=test@example.org commit -qm init --allow-empty`
    await Bun.$`git -C ${root} checkout -qb feature`
    await Bun.$`git -C ${root} -c user.name=test -c user.email=test@example.org commit -qm feature --allow-empty`
    expect(project().worktreeBase).toBe('main')
    const first = await create()
    expect(first.status).toBe(201)
    const agent = await first.json()
    expect(targets(dir)[0]?.cwd).toBe(agent.worktreeId)
    expect((await Bun.$`git -C ${agent.worktreeId} log -1 --format=%s`.text()).trim()).toBe('init')
    await Bun.$`git -C ${root} update-ref refs/remotes/origin/trunk HEAD`
    await Bun.$`git -C ${root} symbolic-ref refs/remotes/origin/HEAD refs/remotes/origin/trunk`
    expect(project().worktreeBase).toBe('origin/trunk')
    const second = await (await create()).json()
    expect(second.worktreeId).not.toBe(agent.worktreeId)
    expect((await Bun.$`git -C ${second.worktreeId} log -1 --format=%s`.text()).trim()).toBe(
      'feature',
    )
    expect(new Set(worktrees(root).map((tree) => tree.branch)).size).toBe(3)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('new worktrees start from the latest remote default branch, or the local copy when fetching fails', async () => {
  const dir = mkdtempSync(tmpdir() + '/hwcx-latest-tree-')
  try {
    const remote = dir + '/remote'
    const root = dir + '/repo'
    const commit = (message: string) =>
      Bun.$`git -C ${remote} -c user.name=test -c user.email=test@example.org commit -qm ${message} --allow-empty`
    await Bun.$`git init -q -b main ${remote}`
    await commit('init')
    await Bun.$`git clone -q ${remote} ${root}`
    registerProject(dir, root)
    const app = createApi(dir, { open: async () => 't1' })
    const headers = {
      'Content-Type': 'application/json',
      cookie: (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!,
    }
    const post = (path: string, body: object) =>
      app.request('/projects/' + registeredProjects(dir)[0]!.id + path, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      })
    const create = async () => {
      const response = await post('/agents', {
        name: 'Codex',
        provider: 'codex',
        worktreeId: 'new',
      })
      expect(response.status).toBe(201)
      const { worktreeId, outdatedBase } = await response.json()
      const subject = await Bun.$`git -C ${worktreeId} log -1 --format=%s`.text()
      return { subject: subject.trim(), outdatedBase }
    }
    await commit('merged')
    expect(await create()).toEqual({ subject: 'merged', outdatedBase: undefined })
    await commit('merged later')
    const [created] = await Promise.all([create(), post('/git', { action: 'fetchAfterRemoval' })])
    expect(created).toEqual({ subject: 'merged later', outdatedBase: undefined })
    await Bun.$`git -C ${root} config remote.origin.skipFetchAll true`
    await Bun.$`git -C ${root} remote add broken ${dir}/missing`
    await commit('beside a broken remote')
    expect(await create()).toEqual({ subject: 'beside a broken remote', outdatedBase: undefined })
    await commit('unreachable')
    await Bun.$`mv ${remote} ${remote}-moved`
    expect(await create()).toEqual({
      subject: 'beside a broken remote',
      outdatedBase: 'origin/main',
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('confirmed uncommitted changes are discarded unless they change while closing or the tree is locked', async () => {
  const dir = mkdtempSync(tmpdir() + '/hwcx-discard-tree-')
  try {
    const root = dir + '/repo'
    const linked = dir + '/linked'
    await Bun.$`git init -q -b main ${root}`
    await Bun.write(root + '/tracked', 'original')
    await Bun.$`git -C ${root} add tracked`
    await Bun.$`git -C ${root} -c user.name=test -c user.email=test@example.org commit -qm init`
    await Bun.$`git -C ${root} worktree add -q -b topic ${linked}`
    registerProject(dir, root)
    let writeWhileClosing = true
    const app = createApi(dir, {
      open: async () => 't1',
      close: async () => {
        if (writeWhileClosing) await Bun.write(linked + '/late', 'late')
        return {}
      },
    })
    const cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
    const headers = { cookie, 'Content-Type': 'application/json' }
    const project = registeredProjects(dir)[0]!
    const { id } = (await (
      await app.request('/projects/' + project.id + '/agents', {
        method: 'POST',
        headers,
        body: JSON.stringify({ name: 'Codex', provider: 'codex', worktreeId: linked }),
      })
    ).json()) as { id: string }
    const discard = async () => {
      const response = await app.request('/agents/' + id + '/worktree-changes', { headers })
      const { fingerprint } = (await response.json()) as UncommittedChanges
      return app.request('/agents/' + id + '/close', {
        method: 'POST',
        headers,
        body: JSON.stringify({ deleteWorktree: linked, discardChanges: fingerprint }),
      })
    }
    await Bun.write(linked + '/tracked', 'edited')
    await Bun.write(linked + '/folder/日本語 draft', 'draft')
    expect((await discard()).status).toBe(409)
    expect(await Bun.file(linked + '/late').text()).toBe('late')
    writeWhileClosing = false
    await Bun.$`git -C ${root} worktree lock ${linked}`
    expect((await discard()).status).toBe(409)
    expect(worktrees(root)).toHaveLength(2)
    await Bun.$`git -C ${root} worktree unlock ${linked}`
    await Bun.$`git clone -q ${root} ${dir}/library`
    await Bun.$`git -C ${linked} -c protocol.file.allow=always submodule add -q ${dir}/library module`.quiet()
    await Bun.$`git -C ${linked} add .`
    await Bun.$`git -C ${linked} -c user.name=test -c user.email=test@example.org commit -qm module`
    expect((await uncommittedChanges(linked))!.count).toBe(0)
    expect((await discard()).status).toBe(409)
    expect(worktrees(root)).toHaveLength(2)
    await Bun.$`git -C ${linked} submodule deinit -q -f module`
    expect((await discard()).status).toBe(409)
    await Bun.write(linked + '/tracked', 'edited again')
    await Bun.$`git init -q ${linked}/nested`
    expect((await discard()).status).toBe(409)
    expect(worktrees(root)).toHaveLength(2)
    rmSync(linked + '/nested', { recursive: true })
    expect((await discard()).status).toBe(200)
    expect(worktrees(root)).toHaveLength(1)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('worktree deletion protects main, dirty and unconfirmed shared trees and keeps the branch', async () => {
  const dir = mkdtempSync(tmpdir() + '/hwcx-remove-tree-')
  try {
    const root = dir + '/repo'
    const linked = dir + '/work tree'
    await Bun.$`git init -q -b main ${root}`
    await Bun.$`git -C ${root} -c user.name=test -c user.email=test@example.org commit -qm init --allow-empty`
    await Bun.$`git -C ${root} worktree add -q -b topic ${linked}`
    registerProject(dir, root)
    const closed: string[] = []
    const states: Record<string, string> = {}
    const app = createApi(dir, {
      open: async () => 't1',
      close: async (agent) => {
        closed.push(agent.id)
        return {}
      },
      getAgentStatuses: async (agents) =>
        Object.fromEntries(agents.map(({ id }) => [id, { state: states[id] ?? 'idle' }])),
    })
    const cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
    const project = registeredProjects(dir)[0]!
    const post = (path: string, body: object) =>
      app.request(path, {
        method: 'POST',
        headers: { cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
    const add = async (worktreeId: string) =>
      (
        await (
          await post('/projects/' + project.id + '/agents', {
            name: 'Codex',
            provider: 'codex',
            worktreeId,
          })
        ).json()
      ).id
    const close = (id: string, deleteWorktree?: string, options: object = {}) =>
      post('/agents/' + id + '/close', { deleteWorktree, ...options })
    expect((await close(await add('main'), root)).status).toBe(409)
    const id = await add(linked)
    expect((await close(id, root)).status).toBe(409)
    await Bun.write(linked + '/draft', 'draft')
    expect((await close(id, linked)).status).toBe(409)
    expect(await Bun.file(linked + '/draft').text()).toBe('draft')
    const readChanges = async () =>
      (await (
        await app.request('/agents/' + id + '/worktree-changes', { headers: { cookie } })
      ).json()) as UncommittedChanges
    const shown = await readChanges()
    expect(shown).toMatchObject({ count: 1, paths: ['draft'] })
    await Bun.write(linked + '/draft', 'edited after confirmation')
    expect((await close(id, linked, { discardChanges: shown.fingerprint })).status).toBe(409)
    expect((await close(id, undefined, { discardChanges: shown.fingerprint })).status).toBe(400)
    expect(await Bun.file(linked + '/draft').text()).toBe('edited after confirmation')
    rmSync(linked + '/draft')
    const other = await add(linked)
    expect((await close(id, linked)).status).toBe(409)
    expect(closed).toEqual([])
    expect((await close(other)).status).toBe(200)
    expect(worktrees(root)).toHaveLength(2)
    const [working, blocked] = [await add(linked), await add(linked)]
    states[working] = 'working'
    states[blocked] = 'blocked'
    const sharingAgentIds = [working, blocked]
    expect((await close(id, linked, { sharingAgentIds: [working] })).status).toBe(409)
    expect((await close(id, undefined, { sharingAgentIds })).status).toBe(400)
    for (const confirmed of ['', 'working']) {
      const response = await close(id, linked, { sharingAgentIds, confirmed })
      expect(response.status).toBe(409)
      expect(await response.json()).toEqual({ warning: 'blocked' })
    }
    expect(closed).toEqual([other])
    expect((await close(id, linked, { sharingAgentIds, confirmed: 'blocked' })).status).toBe(200)
    expect(closed).toEqual([other, id, working, blocked])
    expect(worktrees(root)).toHaveLength(1)
    expect(targets(dir).map((agent) => agent.cwd)).toEqual([root])
    await Bun.$`git -C ${root} show-ref --verify --quiet refs/heads/topic`
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('agents can be closed after their worktree is partly removed or disappears', async () => {
  const dir = mkdtempSync(tmpdir() + '/hwcx-partial-removal-')
  const linked = dir + '/linked'
  const undeletable = linked + '/cache'
  try {
    const root = dir + '/repo'
    await Bun.$`git init -q -b main ${root}`
    await Bun.write(root + '/.gitignore', 'cache/')
    await Bun.$`git -C ${root} add .`
    await Bun.$`git -C ${root} -c user.name=test -c user.email=test@example.org commit -qm init`
    registerProject(dir, root)
    const closed: string[] = []
    const app = createApi(dir, {
      open: async () => 't1',
      close: async (agent) => {
        closed.push(agent.id)
        return {}
      },
    })
    const cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
    const project = registeredProjects(dir)[0]!
    const post = (path: string, body: object) =>
      app.request(path, {
        method: 'POST',
        headers: { cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
    const add = async () => {
      await Bun.$`git -C ${root} worktree add -q ${linked} -B topic`.quiet()
      const response = await post('/projects/' + project.id + '/agents', {
        name: 'Codex',
        provider: 'codex',
        worktreeId: linked,
      })
      return (await response.json()).id as string
    }

    const partlyRemoved = await add()
    await Bun.write(undeletable + '/file', 'cache')
    chmodSync(undeletable, 0o555)
    const removal = await post('/agents/' + partlyRemoved + '/close', { deleteWorktree: linked })
    expect(removal.status).toBe(200)
    expect((await removal.json()).notice).toContain(linked)
    expect(existsSync(undeletable + '/file')).toBe(true)
    expect(worktrees(root)).toHaveLength(1)
    expect(savedAgents(dir)).toEqual([])
    chmodSync(undeletable, 0o755)
    rmSync(linked, { recursive: true })

    const orphaned = await add()
    await Bun.$`git -C ${root} worktree remove ${linked}`
    const refused = await post('/agents/' + orphaned + '/close', { deleteWorktree: linked })
    expect(refused.status).toBe(409)
    expect((await refused.json()).error).toContain('終了')
    expect(closed).toEqual([partlyRemoved])
    expect((await post('/agents/' + orphaned + '/close', {})).status).toBe(200)
    expect(closed).toEqual([partlyRemoved, orphaned])
    expect(savedAgents(dir)).toEqual([])
  } finally {
    if (existsSync(undeletable)) chmodSync(undeletable, 0o755)
    rmSync(dir, { recursive: true, force: true })
  }
})

test('an agent added while its worktree is checked for deletion keeps running', async () => {
  const dir = mkdtempSync(tmpdir() + '/hwcx-remove-race-')
  try {
    const root = dir + '/repo'
    const linked = dir + '/linked'
    await Bun.$`git init -q -b main ${root}`
    await Bun.$`git -C ${root} -c user.name=test -c user.email=test@example.org commit -qm init --allow-empty`
    await Bun.$`git -C ${root} worktree add -q -b topic ${linked}`
    registerProject(dir, root)
    const closed: string[] = []
    const app = createApi(dir, {
      open: async () => 't1',
      close: async (agent) => {
        closed.push(agent.id)
        return {}
      },
      getAgentStatuses: async (agents) =>
        Object.fromEntries(agents.map(({ id }) => [id, { state: 'idle' }])),
    })
    const cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
    const post = (path: string, body: object) =>
      app.request(path, {
        method: 'POST',
        headers: { cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
    const add = () =>
      post('/projects/' + registeredProjects(dir)[0]!.id + '/agents', {
        name: 'Codex',
        provider: 'codex',
        worktreeId: linked,
      })
    const { id } = (await (await add()).json()) as { id: string }
    const status = await holdGitStatus(root)
    const closing = post('/agents/' + id + '/close', { deleteWorktree: linked })
    await status.untilRunning()
    expect((await add()).status).toBe(201)
    await status.release()
    const response = await closing
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({
      error:
        'このワークツリーを使うエージェントが変わりました。画面を再読み込みしてからお試しください',
    })
    expect(closed).toEqual([])
    expect(savedAgents(dir)).toHaveLength(2)
    expect(worktrees(root)).toHaveLength(2)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
