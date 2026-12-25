import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { createApi } from '../../../src/server/api'
import { worktrees } from '../../../src/server/projects/repositories'
import { holdGitStatus, submit } from '../../helpers'

test('fetch shares tracking refs and pull fast-forwards only the requested worktree', async () => {
  const dir = mkdtempSync(tmpdir() + '/hwcx-sync-')
  try {
    const remote = dir + '/remote'
    const repo = dir + '/repo'
    const linked = dir + '/linked'
    const commit = (path: string, message: string) =>
      Bun.$`git -C ${path} -c user.name=test -c user.email=test@example.org commit -qm ${message} --allow-empty`
    const advanceRemote = async (message: string) => {
      await commit(remote, message)
      await Bun.$`git -C ${remote} branch -f topic main`
    }
    await Bun.$`git init -q -b main ${remote}`
    await advanceRemote('init')
    await Bun.$`git clone -q ${remote} ${repo}`
    await Bun.$`git -C ${repo} worktree add -q -b topic ${linked} origin/topic`
    await Bun.write(dir + '/projects.json', JSON.stringify([{ id: 'tmp', path: repo }]))
    const app = createApi(dir)
    const headers = {
      'Content-Type': 'application/json',
      cookie: (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!,
    }
    const sync = async (action: string, branch = 'topic') => {
      const response = await app.request('/projects/tmp/git', {
        method: 'POST',
        headers,
        body: JSON.stringify({ action, worktreeId: linked, branch }),
      })
      return response.json()
    }
    await advanceRemote('next')
    expect(await sync('auto')).toMatchObject({
      branches: [{ sync: { behind: 1 } }, { sync: { behind: 1 } }],
    })
    await advanceRemote('again')
    expect(await sync('auto')).toMatchObject({
      branches: [{ sync: { behind: 1 } }, { sync: { behind: 1 } }],
    })
    expect(await sync('fetch')).toMatchObject({
      branches: [{ sync: { behind: 2 } }, { sync: { behind: 2 } }],
    })
    expect(await sync('pull', 'main')).toHaveProperty('error')
    expect(await sync('pull')).toMatchObject({
      branches: [{ sync: { behind: 2 } }, { sync: { behind: 0 } }],
    })
    await commit(linked, 'local')
    await advanceRemote('upstream')
    expect(await sync('pull')).toHaveProperty('error')
    expect(await sync('fetch')).toMatchObject({
      branches: [{ sync: { behind: 3 } }, { sync: { ahead: 1, behind: 1 } }],
    })
    const [firstFetch, shown, secondFetch, afterRemoval] = await Promise.all([
      sync('fetch'),
      sync('auto'),
      sync('fetch'),
      sync('fetchAfterRemoval'),
    ])
    expect(afterRemoval).toHaveProperty('branches')
    const fetchResults = [firstFetch, secondFetch]
    expect(fetchResults).toContainEqual(expect.objectContaining({ branches: expect.any(Array) }))
    expect(fetchResults).toContainEqual({ error: 'Git 操作中です' })
    expect(shown).toHaveProperty('branches')
    await Bun.$`git -C ${repo} switch -q -c other`
    expect(await sync('auto')).toMatchObject({
      defaultBranch: 'main',
      defaultSync: { ahead: 0, behind: 3 },
      branches: [{ branch: 'other', sync: null }, { branch: 'topic' }],
    })
    await Bun.$`git -C ${repo} remote rename origin team`
    expect(await sync('auto')).toMatchObject({ hasRemote: true })
    await Bun.$`git -C ${repo} remote remove team`
    expect(await sync('auto')).toMatchObject({ hasRemote: false })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('an automatic refresh repeats a recent fetch failure instead of fetching again', async () => {
  const dir = mkdtempSync(tmpdir() + '/hwcx-sync-')
  try {
    const remote = dir + '/remote'
    const repo = dir + '/repo'
    await Bun.$`git init -q -b main ${remote}`
    await Bun.$`git -C ${remote} -c user.name=test -c user.email=test@example.org commit -qm init --allow-empty`
    await Bun.$`git clone -q ${remote} ${repo}`
    await Bun.write(dir + '/projects.json', JSON.stringify([{ id: 'tmp', path: repo }]))
    const app = createApi(dir)
    const headers = {
      'Content-Type': 'application/json',
      cookie: (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!,
    }
    const sync = async (action: string) => {
      const response = await app.request('/projects/tmp/git', {
        method: 'POST',
        headers,
        body: JSON.stringify({ action }),
      })
      return response.json()
    }
    await Bun.$`mv ${remote} ${remote}-moved`
    expect(await sync('auto')).toHaveProperty('error')
    await Bun.$`mv ${remote}-moved ${remote}`
    expect(await sync('auto')).toHaveProperty('error')
    expect(await sync('fetch')).toHaveProperty('branches')
    expect(await sync('auto')).toHaveProperty('branches')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('switching the main worktree to the default branch refuses agents, dirty files and branches open elsewhere', async () => {
  const dir = mkdtempSync(tmpdir() + '/hwcx-sync-')
  try {
    const remote = dir + '/remote'
    const repo = dir + '/repo'
    const linked = dir + '/linked'
    await Bun.$`git init -q -b main ${remote}`
    await Bun.$`git -C ${remote} -c user.name=test -c user.email=test@example.org commit -qm init --allow-empty`
    await Bun.$`git clone -q ${remote} ${repo}`
    await Bun.$`git -C ${repo} switch -q -c topic`
    await Bun.$`git -C ${repo} worktree add -q ${linked} main`
    await Bun.write(dir + '/projects.json', JSON.stringify([{ id: 'tmp', path: repo }]))
    const agents = [{ id: 'claude', projectId: 'tmp', worktreeId: 'main', cli: 'claude' }]
    await Bun.write(dir + '/agents.json', JSON.stringify(agents))
    const app = createApi(dir)
    const headers = {
      'Content-Type': 'application/json',
      cookie: (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!,
    }
    const sync = async (action: string, branch = 'topic') => {
      const response = await app.request('/projects/tmp/git', {
        method: 'POST',
        headers,
        body: JSON.stringify({ action, worktreeId: 'main', branch }),
      })
      return response.json()
    }
    expect(await sync('switch')).toEqual({
      error: 'メインの作業先にエージェントがいるため切り替えられません',
    })
    await Bun.write(dir + '/agents.json', JSON.stringify([{ ...agents[0], worktreeId: linked }]))
    expect(await sync('switch')).toEqual({
      error: 'main は別の作業先で開いているため切り替えられません',
    })
    await Bun.$`git -C ${linked} switch -q --detach`
    await Bun.write(repo + '/draft.txt', 'draft')
    expect(await sync('auto')).toMatchObject({ mainDirty: true })
    expect(await sync('switch')).toEqual({
      error: '未コミットの変更があるため切り替えられません',
    })
    rmSync(repo + '/draft.txt')
    expect(await sync('switch', 'other')).toHaveProperty('error')
    expect(await sync('switch')).toMatchObject({
      mainDirty: false,
      branches: [{ id: 'main', branch: 'main' }, { branch: 'detached HEAD' }],
    })
    expect(await sync('switch', 'main')).toHaveProperty('error')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('an agent added to the main worktree while it is checked keeps its branch', async () => {
  const dir = mkdtempSync(tmpdir() + '/hwcx-sync-race-')
  try {
    const repo = dir + '/repo'
    await Bun.$`git init -q -b main ${repo}`
    await Bun.$`git -C ${repo} -c user.name=test -c user.email=test@example.org commit -qm init --allow-empty`
    await Bun.$`git -C ${repo} switch -q -c topic`
    await Bun.write(dir + '/projects.json', JSON.stringify([{ id: 'tmp', path: repo }]))
    const app = createApi(dir)
    const headers = {
      'Content-Type': 'application/json',
      cookie: (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!,
    }
    const status = await holdGitStatus(repo)
    const switching = app.request('/projects/tmp/git', {
      method: 'POST',
      headers,
      body: JSON.stringify({ action: 'switch', worktreeId: 'main', branch: 'topic' }),
    })
    await status.untilRunning()
    const agents = [{ id: 'claude', projectId: 'tmp', worktreeId: 'main', cli: 'claude' }]
    await Bun.write(dir + '/agents.json', JSON.stringify(agents))
    await status.release()
    expect(await (await switching).json()).toEqual({
      error: 'メインの作業先にエージェントがいるため切り替えられません',
    })
    expect(worktrees(repo)[0]?.branch).toBe('topic')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('non-default branches tracking the default upstream report no sync counts', async () => {
  const dir = mkdtempSync(tmpdir() + '/hwcx-sync-')
  try {
    const remote = dir + '/remote'
    const repo = dir + '/repo'
    const linked = dir + '/linked'
    const commit = (path: string, message: string) =>
      Bun.$`git -C ${path} -c user.name=test -c user.email=test@example.org commit -qm ${message} --allow-empty`
    await Bun.$`git init -q -b main ${remote}`
    await commit(remote, 'init')
    await Bun.$`git clone -q ${remote} ${repo}`
    await Bun.$`git -C ${repo} worktree add -q -b topic ${linked} origin/main`
    await Bun.write(dir + '/projects.json', JSON.stringify([{ id: 'tmp', path: repo }]))
    const app = createApi(dir)
    const headers = {
      'Content-Type': 'application/json',
      cookie: (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!,
    }
    const fetchGit = async () => {
      const response = await app.request('/projects/tmp/git', {
        method: 'POST',
        headers,
        body: JSON.stringify({ action: 'fetch' }),
      })
      return response.json()
    }
    await commit(remote, 'next')
    await commit(linked, 'local')
    expect(await fetchGit()).toMatchObject({
      defaultSync: { ahead: 0, behind: 1 },
      branches: [
        { branch: 'main', sync: { ahead: 0, behind: 1 } },
        { branch: 'topic', sync: null },
      ],
    })
    await Bun.$`git -C ${linked} push -q -u origin topic`
    await commit(linked, 'more')
    expect(await fetchGit()).toMatchObject({
      branches: [
        { branch: 'main', sync: { ahead: 0, behind: 1 } },
        { branch: 'topic', sync: { upstream: 'origin/topic', ahead: 1, behind: 0, gone: false } },
      ],
    })
    const upstream = dir + '/upstream'
    await Bun.$`git clone -q ${remote} ${upstream}`
    await Bun.$`git -C ${repo} remote add upstream ${upstream}`
    await Bun.$`git -C ${repo} fetch -q upstream`
    await Bun.$`git -C ${repo} branch -q --set-upstream-to=upstream/main main`
    await Bun.$`git -C ${linked} branch -q --set-upstream-to=origin/main topic`
    expect(await fetchGit()).toMatchObject({
      defaultSync: { upstream: 'upstream/main', ahead: 0, behind: 1 },
      branches: [
        { branch: 'main', sync: { upstream: 'upstream/main', ahead: 0, behind: 1 } },
        { branch: 'topic', sync: null },
      ],
    })
    await Bun.$`git -C ${linked} branch -q --set-upstream-to=upstream/main topic`
    expect(await fetchGit()).toMatchObject({
      branches: [{ branch: 'main' }, { branch: 'topic', sync: null }],
    })
    await Bun.$`git -C ${linked} branch -q --set-upstream-to=origin/topic topic`
    expect(await fetchGit()).toMatchObject({
      branches: [
        { branch: 'main', sync: { upstream: 'upstream/main', ahead: 0, behind: 1 } },
        { branch: 'topic', sync: { upstream: 'origin/topic', ahead: 1, behind: 0, gone: false } },
      ],
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
