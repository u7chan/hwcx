import { afterEach, beforeEach, expect, test } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { createApi } from '../../../src/server/api'
import { createTempUsage } from '../../../src/server/temp-usage/temp-usage'
import { submit } from '../../helpers'

let dir: string

async function fakeDu(body: string) {
  const path = dir + '/du'
  await Bun.write(path, `#!/bin/sh\ntouch ${dir}/called\n${body}`)
  chmodSync(path, 0o755)
  return path
}

async function readFromApi(du: string, env: Record<string, string>) {
  const app = createApi(dir, { env, tempUsage: createTempUsage({ tempDir: dir, du }) })
  const cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
  return (await app.request('/temp-usage', { headers: { cookie } })).json()
}

beforeEach(() => {
  dir = mkdtempSync(tmpdir() + '/hwcx-temp-usage-')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

test('the folder total is reported even when a subfolder is unreadable', async () => {
  await Bun.write(dir + '/file', new Uint8Array(1024 * 1024).fill(1))
  const unreadable = dir + '/unreadable'
  mkdirSync(unreadable)
  chmodSync(unreadable, 0o000)
  const usage = await createTempUsage({ tempDir: dir }).read()
  chmodSync(unreadable, 0o700)
  expect(usage!.usedBytes).toBeGreaterThanOrEqual(1024 * 1024)
  expect(usage!.usedBytes).toBeLessThan(2 * 1024 * 1024)
  expect(usage!.freeBytes).toBeGreaterThan(0)
})

test('usage is measured only in a server environment', async () => {
  const du = await fakeDu(`printf '2048\\t${dir}\\n'; exit 1`)
  expect(await readFromApi(du, {})).toBeNull()
  expect(existsSync(dir + '/called')).toBe(false)
  rmSync(dir + '/auth.json', { force: true })
  expect(await readFromApi(du, { HWCX_SERVER: '1' })).toMatchObject({ usedBytes: 2048 * 1024 })
})

test('a slow or missing du reports no usage', async () => {
  const slowDu = await fakeDu(`exec sleep 3`)
  const started = Date.now()
  expect(await createTempUsage({ tempDir: dir, du: slowDu, timeoutMs: 50 }).read()).toBeNull()
  expect(Date.now() - started).toBeLessThan(2000)
  expect(await createTempUsage({ tempDir: dir, du: dir + '/missing' }).read()).toBeNull()
})
