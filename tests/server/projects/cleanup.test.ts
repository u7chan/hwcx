import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { createApi } from '../../../src/server/api'
import { findTarget, savedAgents } from '../../../src/server/projects/agents'
import { registerProject, registeredProjects } from '../../../src/server/projects/registry'
import { worktrees } from '../../../src/server/projects/repositories'
import { writeSettings } from '../../../src/server/settings'
import type { CleanupResult, ProjectCleanupInfo } from '../../../src/shared/project'
import { createSandbox, holdGitStatus, submit } from '../../helpers'

async function commit(path: string, message: string, date: string) {
  await Bun.$`git -C ${path} -c user.name=test -c user.email=test@example.org commit -qm ${message} --allow-empty`.env(
    { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
  )
}

async function branchExists(root: string, name: string) {
  return (
    (await Bun.$`git -C ${root} show-ref --verify --quiet refs/heads/${name}`.nothrow())
      .exitCode === 0
  )
}

test('GET /projects/:id/cleanup lists worktrees and branches with statuses, timestamps, and ordering', async () => {
  const dir = mkdtempSync(tmpdir() + '/hwcx-cleanup-list-')
  try {
    const root = dir + '/repo'
    await Bun.$`git init -q -b main ${root}`
    registerProject(dir, root)
    const app = createApi(dir, { open: async () => 't1' })
    const project = registeredProjects(dir)[0]!

    expect((await app.request(`/projects/${project.id}/cleanup`)).status).toBe(401)
    const cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
    const headers = { cookie, 'Content-Type': 'application/json' }

    const empty = await app.request(`/projects/${project.id}/cleanup`, { headers })
    expect(empty.status).toBe(200)
    expect(await empty.json()).toEqual({
      defaultBranch: 'main',
      worktrees: [
        {
          id: 'main',
          path: root,
          branch: 'main',
          available: true,
          dirty: false,
          inUse: false,
          locked: false,
          isMain: true,
        },
      ],
      branches: [],
    })

    await commit(root, 'init', '2026-01-10T00:00:00Z')
    await Bun.$`git -C ${root} branch merged-old`
    await Bun.$`git -C ${root} checkout -qb unmerged-old`
    await commit(root, 'unmerged-old', '2026-01-11T00:00:00Z')
    await Bun.$`git -C ${root} checkout -q main`
    await Bun.$`git -C ${root} checkout -qb merged-via-origin`
    await commit(root, 'origin-only', '2026-01-12T00:00:00Z')
    await Bun.$`git -C ${root} update-ref refs/remotes/origin/main HEAD`
    await Bun.$`git -C ${root} symbolic-ref refs/remotes/origin/HEAD refs/remotes/origin/main`
    await Bun.$`git -C ${root} checkout -q main`

    const cleanTree = dir + '/wt-clean'
    const dirtyTree = dir + '/wt-dirty'
    const lockedTree = dir + '/wt-locked'
    const prunableTree = dir + '/wt-prunable'
    const inUseTree = dir + '/wt-in-use'
    const detachedTree = dir + '/wt-detached'

    await Bun.$`git -C ${root} worktree add -q -b wt-clean ${cleanTree}`
    await Bun.$`git -C ${root} worktree add -q -b wt-dirty ${dirtyTree}`
    await Bun.write(dirtyTree + '/untracked.txt', 'draft')
    await Bun.$`git -C ${root} worktree add -q -b wt-locked ${lockedTree}`
    await Bun.$`git -C ${root} worktree lock ${lockedTree}`
    await Bun.$`git -C ${root} worktree add -q -b wt-prunable ${prunableTree}`
    rmSync(prunableTree, { recursive: true })
    await Bun.$`git -C ${root} worktree add -q -b wt-in-use ${inUseTree}`
    await Bun.$`git -C ${root} worktree add -q --detach ${detachedTree}`

    const created = await app.request(`/projects/${project.id}/agents`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: 'Codex', provider: 'codex', worktreeId: inUseTree }),
    })
    expect(created.status).toBe(201)

    const res = await app.request(`/projects/${project.id}/cleanup`, { headers })
    expect(res.status).toBe(200)
    const info = (await res.json()) as ProjectCleanupInfo
    expect(info.defaultBranch).toBe('main')

    const byPath = new Map(info.worktrees.map((item) => [item.path, item]))
    expect(byPath.get(cleanTree)).toMatchObject({
      branch: 'wt-clean',
      available: true,
      dirty: false,
      inUse: false,
      locked: false,
      isMain: false,
      updatedAt: Date.parse('2026-01-10T00:00:00Z'),
    })
    expect(byPath.get(dirtyTree)).toMatchObject({ available: true, dirty: true, inUse: false })
    expect(byPath.get(lockedTree)).toMatchObject({ available: true, locked: true })
    expect(byPath.get(prunableTree)).toMatchObject({ available: false, dirty: false })
    expect(byPath.get(inUseTree)).toMatchObject({ inUse: true })
    expect(byPath.get(detachedTree)).toMatchObject({
      branch: 'detached HEAD',
      updatedAt: Date.parse('2026-01-10T00:00:00Z'),
    })
    expect(info.worktrees.at(-1)?.isMain).toBe(true)

    const byBranch = new Map(info.branches.map((item) => [item.name, item]))
    expect(byBranch.get('merged-old')).toMatchObject({
      merged: true,
      noCommits: true,
      isDefault: false,
      checkedOut: false,
      updatedAt: Date.parse('2026-01-10T00:00:00Z'),
    })
    expect(byBranch.get('merged-via-origin')).toMatchObject({
      merged: true,
      noCommits: false,
      isDefault: false,
      checkedOut: false,
      updatedAt: Date.parse('2026-01-12T00:00:00Z'),
    })
    expect(byBranch.get('unmerged-old')).toMatchObject({
      merged: false,
      noCommits: false,
      isDefault: false,
      checkedOut: false,
      updatedAt: Date.parse('2026-01-11T00:00:00Z'),
    })
    expect(byBranch.get('wt-in-use')).toMatchObject({ checkedOut: true })
    expect(byBranch.get('main')).toMatchObject({ isDefault: true })
    expect(info.branches.slice(0, 2).map((b) => b.name)).toEqual([
      'merged-old',
      'merged-via-origin',
    ])
    expect(info.branches.at(-1)?.name).toBe('main')
    expect((await app.request('/projects/unknown/cleanup', { headers })).status).toBe(404)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('POST /projects/:id/cleanup removes valid targets and reports protected or dirty failures', async () => {
  const dir = mkdtempSync(tmpdir() + '/hwcx-cleanup-post-')
  try {
    const root = dir + '/repo'
    await Bun.$`git init -q -b main ${root}`
    await commit(root, 'init', '2026-01-10T00:00:00Z')
    await Bun.$`git -C ${root} branch merged-a`
    await Bun.$`git -C ${root} checkout -qb merged-origin`
    await commit(root, 'origin', '2026-01-11T00:00:00Z')
    await Bun.$`git -C ${root} update-ref refs/remotes/origin/main HEAD`
    await Bun.$`git -C ${root} symbolic-ref refs/remotes/origin/HEAD refs/remotes/origin/main`
    await Bun.$`git -C ${root} checkout -q main`
    await Bun.$`git -C ${root} checkout -qb unmerged-keep`
    await commit(root, 'keep', '2026-01-12T00:00:00Z')
    await Bun.$`git -C ${root} checkout -q main`
    await Bun.$`git -C ${root} checkout -qb unmerged-force`
    await commit(root, 'force', '2026-01-13T00:00:00Z')
    await Bun.$`git -C ${root} checkout -q main`

    const cleanTree = dir + '/wt-clean'
    const dirtyTree = dir + '/wt-dirty'
    const prunableTree = dir + '/wt-prunable'
    const inUseTree = dir + '/wt-in-use'
    const lockedTree = dir + '/wt-locked'

    await Bun.$`git -C ${root} worktree add -q -b wt-clean ${cleanTree}`
    await Bun.$`git -C ${root} worktree add -q -b wt-dirty ${dirtyTree}`
    await Bun.write(dirtyTree + '/draft', 'dirty')
    await Bun.$`git -C ${root} worktree add -q -b wt-prunable ${prunableTree}`
    rmSync(prunableTree, { recursive: true })
    await Bun.$`git -C ${root} worktree add -q -b wt-in-use ${inUseTree}`
    await Bun.$`git -C ${root} worktree add -q -b wt-locked ${lockedTree}`
    await Bun.$`git -C ${root} worktree lock ${lockedTree}`

    registerProject(dir, root)
    const app = createApi(dir, { open: async () => 't1' })
    const project = registeredProjects(dir)[0]!

    expect(
      (
        await app.request(`/projects/${project.id}/cleanup`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ branches: ['merged-a'] }),
        })
      ).status,
    ).toBe(401)

    const cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
    const headers = { cookie, 'Content-Type': 'application/json' }
    const post = (body: object, id = project.id) =>
      app.request(`/projects/${id}/cleanup`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      })

    await app.request(`/projects/${project.id}/agents`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: 'Codex', provider: 'codex', worktreeId: inUseTree }),
    })

    expect((await post({})).status).toBe(400)
    expect((await post({ worktrees: [123] })).status).toBe(400)
    expect((await post({ branches: ['merged-a'] }, 'missing')).status).toBe(404)

    const res = await post({
      worktrees: [root, cleanTree, dirtyTree, prunableTree, inUseTree, lockedTree],
      branches: [
        'main',
        'merged-a',
        'merged-origin',
        'unmerged-keep',
        'unmerged-force',
        'wt-clean',
        'wt-in-use',
      ],
      forceBranches: ['unmerged-force'],
    })
    expect(res.status).toBe(200)
    const result = (await res.json()) as CleanupResult

    expect(result.deletedWorktrees).toEqual([cleanTree, prunableTree])
    expect(result.deletedBranches).toEqual([
      'merged-a',
      'merged-origin',
      'unmerged-force',
      'wt-clean',
    ])
    expect(result.failures.map((item) => [item.kind, item.target])).toEqual([
      ['worktree', root],
      ['worktree', dirtyTree],
      ['worktree', inUseTree],
      ['worktree', lockedTree],
      ['branch', 'main'],
      ['branch', 'unmerged-keep'],
      ['branch', 'wt-in-use'],
    ])
    expect(worktrees(root).map((tree) => tree.path)).toEqual([
      root,
      dirtyTree,
      inUseTree,
      lockedTree,
    ])
    expect(await branchExists(root, 'merged-a')).toBe(false)
    expect(await branchExists(root, 'merged-origin')).toBe(false)
    expect(await branchExists(root, 'unmerged-force')).toBe(false)
    expect(await branchExists(root, 'wt-clean')).toBe(false)
    expect(await branchExists(root, 'unmerged-keep')).toBe(true)
    expect(await branchExists(root, 'main')).toBe(true)
    expect(result.projects[0]?.worktrees.map((tree) => tree.path)).toEqual([
      root,
      dirtyTree,
      inUseTree,
      lockedTree,
    ])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('agent close can optionally delete merged or confirmed unmerged worktree branches', async () => {
  const dir = mkdtempSync(tmpdir() + '/hwcx-close-branch-')
  try {
    const root = dir + '/repo'
    await Bun.$`git init -q -b main ${root}`
    await commit(root, 'init', '2026-01-10T00:00:00Z')

    const mergedTree = dir + '/wt-merged'
    const unmergedTree = dir + '/wt-unmerged'
    const landedTree = dir + '/wt-landed'
    const detachedTree = dir + '/wt-detached'
    await Bun.$`git -C ${root} worktree add -q -b topic-merged ${mergedTree}`
    await Bun.$`git -C ${root} worktree add -q -b topic-unmerged ${unmergedTree}`
    await commit(unmergedTree, 'wip', '2026-01-11T00:00:00Z')
    await Bun.$`git -C ${root} worktree add -q -b topic-landed ${landedTree}`
    await commit(landedTree, 'landed', '2026-01-12T00:00:00Z')
    await Bun.$`git -C ${root} merge -q --ff-only topic-landed`
    await Bun.$`git -C ${root} worktree add -q --detach ${detachedTree}`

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
    const headers = { cookie, 'Content-Type': 'application/json' }
    const project = registeredProjects(dir)[0]!

    const add = async (worktreeId: string) =>
      (
        await (
          await app.request(`/projects/${project.id}/agents`, {
            method: 'POST',
            headers,
            body: JSON.stringify({ name: 'Codex', provider: 'codex', worktreeId }),
          })
        ).json()
      ).id as string

    const mainAgent = await add('main')
    const mergedAgent = await add(mergedTree)
    const unmergedAgent = await add(unmergedTree)
    const landedAgent = await add(landedTree)
    const detachedAgent = await add(detachedTree)

    expect((await app.request(`/agents/${mergedAgent}/worktree-branch`)).status).toBe(401)
    expect((await app.request('/agents/missing/worktree-branch', { headers })).status).toBe(404)
    expect(
      await (await app.request(`/agents/${mainAgent}/worktree-branch`, { headers })).json(),
    ).toEqual({ branch: null, merged: false, noCommits: false })
    expect(
      await (await app.request(`/agents/${detachedAgent}/worktree-branch`, { headers })).json(),
    ).toEqual({ branch: null, merged: false, noCommits: false })
    expect(
      await (await app.request(`/agents/${mergedAgent}/worktree-branch`, { headers })).json(),
    ).toEqual({ branch: 'topic-merged', merged: true, noCommits: true })
    const duplicate = dir + '/wt-duplicate'
    await Bun.$`git -C ${root} worktree add -q --force ${duplicate} topic-merged`
    expect(
      await (await app.request(`/agents/${mergedAgent}/worktree-branch`, { headers })).json(),
    ).toEqual({ branch: null, merged: false, noCommits: false })
    await Bun.$`git -C ${root} worktree remove ${duplicate}`
    expect(
      await (await app.request(`/agents/${landedAgent}/worktree-branch`, { headers })).json(),
    ).toEqual({ branch: 'topic-landed', merged: true, noCommits: false })
    expect(
      await (await app.request(`/agents/${unmergedAgent}/worktree-branch`, { headers })).json(),
    ).toEqual({ branch: 'topic-unmerged', merged: false, noCommits: false })

    const close = (id: string, body: object) =>
      app.request(`/agents/${id}/close`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      })

    expect((await close(mergedAgent, { deleteBranch: 'topic-merged' })).status).toBe(400)
    expect(
      (await close(mergedAgent, { deleteWorktree: mergedTree, deleteBranch: 'other' })).status,
    ).toBe(409)
    expect(
      (
        await close(unmergedAgent, {
          deleteWorktree: unmergedTree,
          deleteBranch: 'topic-unmerged',
        })
      ).status,
    ).toBe(409)
    expect(closed).toEqual([])
    expect(await branchExists(root, 'topic-unmerged')).toBe(true)

    expect(
      (
        await close(mergedAgent, {
          deleteWorktree: mergedTree,
          deleteBranch: 'topic-merged',
        })
      ).status,
    ).toBe(200)
    expect(await branchExists(root, 'topic-merged')).toBe(false)

    expect(
      (
        await close(unmergedAgent, {
          deleteWorktree: unmergedTree,
          deleteBranch: 'topic-unmerged',
          forceDeleteBranch: true,
        })
      ).status,
    ).toBe(200)
    expect(await branchExists(root, 'topic-unmerged')).toBe(false)
    expect(closed).toEqual([mergedAgent, unmergedAgent])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test.each(['switch', 'commit'])(
  'agent close keeps a worktree after a concurrent %s',
  async (change) => {
    const dir = await createSandbox()
    try {
      const root = dir + '/sandbox'
      const linked = dir + '/linked'
      await commit(root, 'init', '2026-01-10T00:00:00Z')
      await Bun.$`git -C ${root} worktree add -q -b topic ${linked}`
      writeSettings(dir + '/agents.json', [{ ...savedAgents(dir)[0], worktreeId: linked }])
      const app = createApi(dir, {
        close: async () => {
          if (change === 'switch') await Bun.$`git -C ${linked} switch -qc other`
          else await commit(linked, 'new work', '2026-01-11T00:00:00Z')
          return {}
        },
      })
      const cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
      const response = await app.request('/agents/codex/close', {
        method: 'POST',
        headers: { cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deleteWorktree: linked,
          ...(change === 'commit' ? { deleteBranch: 'topic', forceDeleteBranch: true } : {}),
        }),
      })
      expect(response.status).toBe(409)
      expect(findTarget(dir, 'codex')?.cwd).toBe(linked)
      expect(await branchExists(root, 'topic')).toBe(true)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  },
)

test('squash-merged branches count as merged until they gain new commits', async () => {
  const dir = mkdtempSync(tmpdir() + '/hwcx-cleanup-squash-')
  try {
    const root = dir + '/repo'
    await Bun.$`git init -q -b main ${root}`
    await commit(root, 'init', '2026-01-10T00:00:00Z')
    const write = async (file: string, text: string) => {
      await Bun.write(root + '/' + file, text)
      await Bun.$`git -C ${root} add ${file}`
      await commit(root, file, '2026-01-11T00:00:00Z')
    }
    for (const branch of ['squashed', 'squashed-then-changed']) {
      await Bun.$`git -C ${root} checkout -qb ${branch} main`
      await write(branch + '-a.txt', 'first\n')
      await write(branch + '-b.txt', 'second\n')
      await Bun.$`git -C ${root} checkout -q main`
      await Bun.$`git -C ${root} merge -q --squash ${branch}`.quiet()
      await commit(root, 'squash ' + branch, '2026-01-12T00:00:00Z')
    }
    await write('squashed-a.txt', 'changed on main later\n')
    await Bun.$`git -C ${root} checkout -q squashed-then-changed`
    await write('extra.txt', 'extra\n')
    await Bun.$`git -C ${root} checkout -q main`

    registerProject(dir, root)
    const app = createApi(dir)
    const project = registeredProjects(dir)[0]!
    const cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
    const headers = { cookie, 'Content-Type': 'application/json' }
    const path = `/projects/${project.id}/cleanup`
    const info = (await (await app.request(path, { headers })).json()) as ProjectCleanupInfo
    expect(Object.fromEntries(info.branches.map(({ name, merged }) => [name, merged]))).toEqual({
      main: true,
      squashed: true,
      'squashed-then-changed': false,
    })

    const response = await app.request(path, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        worktrees: [],
        branches: ['squashed', 'squashed-then-changed'],
        forceBranches: [],
      }),
    })
    const result = (await response.json()) as CleanupResult
    expect(result.deletedBranches).toEqual(['squashed'])
    expect(await branchExists(root, 'squashed')).toBe(false)
    expect(await branchExists(root, 'squashed-then-changed')).toBe(true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test.each(['switch', 'commit'])(
  'cleanup protects a worktree and its branch after a concurrent %s',
  async (change) => {
    const dir = await createSandbox()
    try {
      const root = dir + '/sandbox'
      const linked = dir + '/linked'
      await commit(root, 'init', '2026-01-10T00:00:00Z')
      await Bun.$`git -C ${root} worktree add -q -b topic ${linked}`
      await Bun.$`git -C ${root} branch moving`
      await Bun.$`git -C ${root} branch unchanged`
      await commit(root, 'next', '2026-01-11T00:00:00Z')
      const app = createApi(dir)
      const cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
      const status = await holdGitStatus(root)
      const cleaning = app.request('/projects/sandbox/cleanup', {
        method: 'POST',
        headers: { cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          worktrees: [linked],
          branches: ['topic', 'moving', 'unchanged'],
          forceBranches: ['topic', 'moving'],
        }),
      })
      await status.untilRunning()
      await Bun.$`git -C ${root} update-ref refs/heads/moving refs/heads/main`
      if (change === 'switch')
        await Bun.$`git -C ${linked} -c core.fsmonitor=false switch -qc other`
      else await Bun.$`git -C ${linked} update-ref HEAD refs/heads/main`
      await status.release()
      const result = (await (await cleaning).json()) as CleanupResult
      expect(result.deletedWorktrees).toEqual([])
      expect(result.deletedBranches).toEqual(['unchanged'])
      expect(result.failures.map(({ target }) => target)).toEqual([linked, 'topic', 'moving'])
      expect(worktrees(root)).toHaveLength(2)
      expect(await branchExists(root, 'topic')).toBe(true)
      expect(await branchExists(root, 'moving')).toBe(true)
      expect(await branchExists(root, 'unchanged')).toBe(false)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  },
)

test('cleanup keeps a worktree that gains an agent while it is checked', async () => {
  const dir = mkdtempSync(tmpdir() + '/hwcx-cleanup-race-')
  try {
    const root = dir + '/repo'
    const linked = dir + '/linked'
    await Bun.$`git init -q -b main ${root}`
    await commit(root, 'init', '2026-01-10T00:00:00Z')
    await Bun.$`git -C ${root} worktree add -q -b topic ${linked}`
    registerProject(dir, root)
    const app = createApi(dir, { open: async () => 't1' })
    const cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
    const post = (path: string, body: object) =>
      app.request(`/projects/${registeredProjects(dir)[0]!.id}/${path}`, {
        method: 'POST',
        headers: { cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
    const status = await holdGitStatus(root)
    const cleaning = post('cleanup', { worktrees: [linked] })
    await status.untilRunning()
    const agent = { name: 'Codex', provider: 'codex', worktreeId: linked }
    expect((await post('agents', agent)).status).toBe(201)
    await status.release()
    const result = (await (await cleaning).json()) as CleanupResult
    expect(result.deletedWorktrees).toEqual([])
    expect(result.failures.map((item) => item.reason)).toEqual(['エージェントが使用中です'])
    expect(worktrees(root)).toHaveLength(2)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
