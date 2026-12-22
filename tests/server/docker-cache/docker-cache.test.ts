import { afterEach, beforeEach, expect, test } from 'bun:test'
import { chmodSync, existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { createApi } from '../../../src/server/api'
import { createDockerCache } from '../../../src/server/docker-cache/docker-cache'
import { submit } from '../../helpers'

let dir: string

const diskUsage = [
  { Type: 'Images', Reclaimable: '2.196GB (63%)' },
  { Type: 'Local Volumes', Reclaimable: '0B' },
  { Type: 'Build Cache', Reclaimable: '2.027GB' },
]
  .map((usage) => JSON.stringify(usage))
  .join('\n')

async function fakeDocker(body: string) {
  const path = dir + '/docker'
  await Bun.write(path, `#!/bin/sh\necho "$*" >> ${dir}/calls\n${body}`)
  chmodSync(path, 0o755)
  return createDockerCache(path)
}

async function client(
  dockerCache: ReturnType<typeof createDockerCache>,
  env: Record<string, string> = { HWCX_SERVER: '1' },
) {
  const app = createApi(dir, { env, dockerCache })
  const cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
  return (method: string, path: string) => app.request(path, { method, headers: { cookie } })
}

beforeEach(() => {
  dir = mkdtempSync(tmpdir() + '/hwcx-docker-cache-')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

test('only the build cache is measured and pruned', async () => {
  const request = await client(await fakeDocker(`[ "$1" = system ] && echo '${diskUsage}'; exit 0`))
  expect(await (await request('GET', '/docker-cache')).json()).toEqual({ reclaimable: '2.0 GB' })
  expect((await request('POST', '/docker-cache/prune')).status).toBe(200)
  expect((await Bun.file(dir + '/calls').text()).trim().split('\n')).toEqual([
    'system df --format {{json .}}',
    'builder prune --all --force',
  ])
})

test.each([
  ['12.96MB', '13.0 MB'],
  ['512MB', '512 MB'],
  ['0B', '0 B'],
])('a reclaimable size of %s is shown as %s', async (dockerSize, reclaimable) => {
  const usage = JSON.stringify({ Type: 'Build Cache', Reclaimable: dockerSize })
  expect(await (await fakeDocker(`echo '${usage}'`)).read()).toEqual({ reclaimable })
})

test('docker is never called outside a server environment', async () => {
  const request = await client(await fakeDocker(`echo '${diskUsage}'`), {})
  expect(await (await request('GET', '/docker-cache')).json()).toBeNull()
  expect((await request('POST', '/docker-cache/prune')).status).toBe(404)
  expect(existsSync(dir + '/calls')).toBe(false)
})

test('an unreachable or missing docker reports no cache', async () => {
  expect(await (await fakeDocker('exit 1')).read()).toBeNull()
  expect(await createDockerCache(dir + '/missing').read()).toBeNull()
})

test('a failed prune reports its exit code and the end of its error output', async () => {
  const request = await client(await fakeDocker('seq 1 30 >&2; exit 3'))
  const response = await request('POST', '/docker-cache/prune')
  expect(response.status).toBe(500)
  const { error, errorTail } = await response.json()
  expect(error).toContain('3')
  expect(errorTail.split('\n')).toEqual(Array.from({ length: 10 }, (_, index) => `${index + 21}`))
})

test('pruning twice at once runs docker only once', async () => {
  const cache = await fakeDocker('sleep 0.1')
  expect(await Promise.all([cache.prune(), cache.prune()])).toEqual([null, null])
  expect((await Bun.file(dir + '/calls').text()).trim().split('\n')).toHaveLength(1)
})
