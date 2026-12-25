import { expect, test } from 'bun:test'
import { rmSync } from 'node:fs'
import { createApi } from '../../../src/server/api'
import { addFavoritePath } from '../../../src/server/projects/registry'
import { createSandbox, submit } from '../../helpers'

test('favorite prompts are created, updated and removed per project', async () => {
  const dir = await createSandbox()
  try {
    const app = createApi(dir)
    const headers = { 'Content-Type': 'application/json', cookie: '' }
    const url = '/projects/sandbox/favorite-prompts'
    const send = (method: string, path: string, body?: unknown) =>
      app.request(path, { method, headers, body: JSON.stringify(body) })
    const weekly = { name: '週次', text: '依存を更新\nPR を作成' }
    expect((await send('POST', url, weekly)).status).toBe(401)
    headers.cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
    addFavoritePath(dir, 'sandbox', 'docs/')

    for (const body of [
      null,
      { name: '週次' },
      { ...weekly, name: ' ' },
      { ...weekly, name: 'a\nb' },
      { ...weekly, name: 'a'.repeat(41) },
      { ...weekly, text: ' \n' },
      { ...weekly, text: 'a'.repeat(8001) },
    ])
      expect((await send('POST', url, body)).status).toBe(400)
    expect((await send('POST', '/projects/unknown/favorite-prompts', weekly)).status).toBe(404)

    expect((await send('POST', url, weekly)).status).toBe(200)
    expect((await send('POST', url, weekly)).status).toBe(409)
    const added = await (await send('POST', url, { name: ' 確認 ', text: ' /review ' })).json()
    const [first, second] = added.prompts
    expect(first).toEqual({ id: expect.any(String), ...weekly })
    expect(second).toEqual({ id: expect.any(String), name: '確認', text: '/review' })

    expect((await send('PUT', `${url}/${second.id}`, weekly)).status).toBe(409)
    expect((await send('PUT', `${url}/unknown`, { name: '別', text: 'a' })).status).toBe(404)
    const updated = await send('PUT', `${url}/${first.id}`, { ...weekly, text: '更新だけ' })
    expect(await updated.json()).toEqual({ prompts: [{ ...first, text: '更新だけ' }, second] })

    const removed = await send('DELETE', `${url}/${first.id}`)
    expect(await removed.json()).toEqual({ prompts: [second] })
    const [project] = await (await app.request('/projects', { headers })).json()
    expect(project.favoritePrompts).toEqual([second])
    expect(project.favoritePaths).toEqual([{ path: 'docs/', worktreeIds: [] }])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
