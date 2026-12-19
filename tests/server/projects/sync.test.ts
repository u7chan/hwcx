import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { createApi } from '../../../src/server/api'
import { submit } from '../../helpers'

test('fetch shares tracking refs and pull fast-forwards only the requested worktree', async () => {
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
    const sync = async (action: string, branch = 'topic') => {
      const response = await app.request('/projects/tmp/git', {
        method: 'POST',
        headers,
        body: JSON.stringify({ action, worktreeId: linked, branch }),
      })
      return response.json()
    }
    await commit(remote, 'next')
    expect(await sync('auto')).toMatchObject({
      branches: [{ sync: { behind: 1 } }, { sync: { behind: 1 } }],
    })
    await commit(remote, 'again')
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
    await commit(remote, 'upstream')
    expect(await sync('pull')).toHaveProperty('error')
    expect(await sync('fetch')).toMatchObject({
      branches: [{ sync: { behind: 3 } }, { sync: { ahead: 1, behind: 1 } }],
    })
    const [firstFetch, shown, secondFetch] = await Promise.all([
      sync('fetch'),
      sync('auto'),
      sync('fetch'),
    ])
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
