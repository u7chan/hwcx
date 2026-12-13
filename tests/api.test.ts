import { expect, test } from 'bun:test'
import { api, createApi } from '../src/server/api'

test('GET /projects returns Git projects with agents and worktrees', async () => {
  const res = await api.request('/projects')
  expect(res.status).toBe(200)
  const projects = await res.json()
  const string = expect.any(String)
  expect(projects).toContainEqual({
    id: string,
    name: string,
    repository: { kind: 'remote', url: string },
    agents: expect.arrayContaining([{ id: string, name: string, worktreeId: string }]),
    worktrees: expect.arrayContaining([{ id: string, path: string, branch: string }]),
  })
  expect(projects).toContainEqual(
    expect.objectContaining({
      repository: { kind: 'local', path: string },
    }),
  )
})

test('GET /core returns only the core name and version', async () => {
  const app = createApi(async () => ({ core: { name: 'test' }, version: '1.0', pid: 42 }))
  const res = await app.request('/core')
  expect(res.status).toBe(200)
  expect(await res.json()).toEqual({ name: 'test', version: '1.0' })
})

test('GET /core returns 503 when core is unavailable', async () => {
  const app = createApi(async () => {
    throw new Error('offline')
  })
  const res = await app.request('/core')
  expect(res.status).toBe(503)
  expect(await res.json()).toEqual({ error: expect.any(String) })
})
