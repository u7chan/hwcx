import { expect, test } from 'bun:test'
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createApi } from '../../../src/server/api'
import { addFavoritePath } from '../../../src/server/projects/registry'
import { createSandbox, submit } from '../../helpers'

test('favorite paths are stored per project and report the worktrees that contain them', async () => {
  const dir = await createSandbox()
  try {
    const root = dir + '/sandbox'
    const linked = dir + '/linked'
    await Bun.$`git -C ${root} -c user.name=t -c user.email=t@example.com commit -q --allow-empty -m init`
    await Bun.$`git -C ${root} worktree add -q -b other ${linked}`.quiet()
    mkdirSync(root + '/projects/shared', { recursive: true })
    mkdirSync(linked + '/projects/shared', { recursive: true })
    mkdirSync(linked + '/projects/new')
    const app = createApi(dir)
    const headers = { 'Content-Type': 'application/json', cookie: '' }
    const url = '/projects/sandbox/favorite-paths'
    const post = (path: string, body: unknown) =>
      app.request(path, { method: 'POST', headers, body: JSON.stringify(body) })
    expect((await post(url, { path: 'projects/shared/' })).status).toBe(401)
    headers.cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!

    for (const path of ['', '/etc/', '../linked/', 'projects/../../linked/', 'a\nb'])
      expect((await post(url, { path })).status).toBe(400)
    expect((await post('/projects/unknown/favorite-paths', { path: 'a' })).status).toBe(404)

    for (const path of ['projects/shared/', 'projects/new/', 'projects/gone/', 'projects/new/'])
      expect((await post(url, { path })).status).toBe(200)
    const listed = await (await app.request(url, { headers })).json()
    expect(listed).toEqual([
      { path: 'projects/shared/', worktreeIds: ['main', linked] },
      { path: 'projects/new/', worktreeIds: [linked] },
      { path: 'projects/gone/', worktreeIds: [] },
    ])

    expect((await post(url + '/remove', { paths: [] })).status).toBe(400)
    const remaining = await post(url + '/remove', { paths: ['projects/gone/', 'projects/new/'] })
    expect(await remaining.json()).toEqual([listed[0]])
    const projects = await (await app.request('/projects', { headers })).json()
    expect(projects[0].favoritePaths).toEqual([listed[0]])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('favorite paths behind links that leave the worktree are reported as missing', async () => {
  const dir = await createSandbox()
  try {
    const root = dir + '/sandbox'
    mkdirSync(dir + '/outside/secret', { recursive: true })
    writeFileSync(dir + '/outside/secret.txt', '')
    mkdirSync(root + '/apps/web', { recursive: true })
    symlinkSync(dir + '/outside', root + '/external')
    symlinkSync(root + '/apps', root + '/internal')
    const located = [
      'external/secret/',
      'external/secret.txt',
      'external/',
      'external//',
      'external/.//',
      'external',
      'internal/web/',
      'apps/web',
      'apps/web/',
    ].map((path) => addFavoritePath(dir, 'sandbox', path)!.at(-1))
    expect(located).toEqual([
      { path: 'external/secret/', worktreeIds: [] },
      { path: 'external/secret.txt', worktreeIds: [] },
      { path: 'external/', worktreeIds: [] },
      { path: 'external//', worktreeIds: [] },
      { path: 'external/.//', worktreeIds: [] },
      { path: 'external', worktreeIds: ['main'] },
      { path: 'internal/web/', worktreeIds: ['main'] },
      { path: 'apps/web', worktreeIds: [] },
      { path: 'apps/web/', worktreeIds: ['main'] },
    ])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
