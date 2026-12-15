import { rmSync } from 'node:fs'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { createApi } from '../../src/server/api'
import { authorized, createSandbox } from '../helpers'

let dir: string
beforeEach(async () => {
  dir = await createSandbox()
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

test('GET /core returns only the core name and version', async () => {
  const app = createApi(dir, {
    getStatus: async () => ({
      core: { name: 'test' },
      version: '1.0',
      pid: 42,
    }),
  })
  const res = await authorized(app, '/core')
  expect(res.status).toBe(200)
  expect(await res.json()).toEqual({ name: 'test', version: '1.0' })
})

test('GET /core returns 503 when core is unavailable', async () => {
  const app = createApi(dir, {
    getStatus: async () => {
      throw new Error('offline')
    },
  })
  const res = await authorized(app, '/core')
  expect(res.status).toBe(503)
  expect(await res.json()).toEqual({ error: expect.any(String) })
})
