import { rmSync } from 'node:fs'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { createServer } from '../../src/server/app'
import { createSandbox } from '../helpers'

let dir: string
beforeEach(async () => {
  dir = await createSandbox()
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

test('health is public', async () => {
  using server = Bun.serve({ ...createServer(dir), hostname: '127.0.0.1', port: 0 })
  const response = await fetch(new URL('/health', server.url))
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({ status: 'ok' })
})
