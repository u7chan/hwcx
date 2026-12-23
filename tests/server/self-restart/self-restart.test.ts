import { afterEach, beforeEach, expect, test } from 'bun:test'
import { chmodSync, existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { createApi } from '../../../src/server/api'
import { createServer } from '../../../src/server/app'
import { submit } from '../../helpers'

let dir: string
let remote: string
let checkout: string
let linked: string
let app: ReturnType<typeof createApi>
let headers: Record<string, string>

function commit(message: string) {
  return Bun.$`git -C ${remote} -c user.name=test -c user.email=test@example.org commit -qm ${message} --allow-empty`
}

async function script(name: string, body: string) {
  const path = `${dir}/${name}`
  await Bun.write(path, '#!/bin/sh\n' + body)
  chmodSync(path, 0o755)
  return path
}

function request(method: string, path: string, body?: unknown) {
  return app.request(path, { method, headers, body: body ? JSON.stringify(body) : undefined })
}

function configure(command: string, afterPull = true, projectId = 'hwcx') {
  return request('PUT', '/self-restart', { command, projectId, afterPull })
}

async function pull(worktreeId = 'main', branch = 'main', projectId = 'hwcx') {
  await commit('next')
  return pullWithoutNewCommit(worktreeId, branch, projectId)
}

async function pullWithoutNewCommit(worktreeId = 'main', branch = 'main', projectId = 'hwcx') {
  const body = { action: 'pull', worktreeId, branch }
  return (await request('POST', `/projects/${projectId}/git`, body)).json()
}

async function failure() {
  return (await (await request('GET', '/self-restart/failure')).json()).failure
}

beforeEach(async () => {
  dir = realpathSync(mkdtempSync(tmpdir() + '/hwcx-restart-'))
  remote = dir + '/remote'
  checkout = dir + '/hwcx'
  linked = dir + '/linked'
  await Bun.$`git init -q -b main ${remote}`
  await commit('init')
  await Bun.$`git clone -q ${remote} ${checkout}`
  await Bun.$`git clone -q ${remote} ${dir}/other`
  await Bun.$`git -C ${checkout} worktree add -q -b topic ${linked} origin/main`
  await Bun.write(
    dir + '/projects.json',
    JSON.stringify([
      { id: 'hwcx', path: checkout },
      { id: 'other', path: dir + '/other' },
    ]),
  )
  app = createApi(dir, { env: { HWCX_SERVER: '1' } })
  headers = {
    'Content-Type': 'application/json',
    cookie: (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!,
  }
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

test('only an executable file and a registered project can be saved', async () => {
  const command = await script('restart', 'exit 0')
  await Bun.write(dir + '/plain', 'exit 0')
  for (const path of ['restart', '~/restart', dir + '/plain', dir + '/missing', dir])
    expect((await configure(path)).status).toBe(400)
  expect((await configure(command, true, 'unknown')).status).toBe(400)
  expect((await request('POST', '/self-restart')).status).toBe(409)
  expect((await configure(command)).status).toBe(200)
  expect(await (await request('GET', '/self-restart')).json()).toEqual({
    command,
    projectId: 'hwcx',
    afterPull: true,
  })
  expect((await configure('', false, '')).status).toBe(200)
})

test('only pulling new commits into the main checkout of the target project restarts', async () => {
  const command = await script('restart', `pwd >> ${dir}/ran`)
  await configure(command)
  expect(await pull(linked, 'topic')).toMatchObject({ restarting: false })
  expect(await pull('main', 'main', 'other')).toMatchObject({ restarting: false })
  expect(await pull('main', 'topic')).toHaveProperty('error')
  await configure(command, false)
  expect(await pull()).toMatchObject({ restarting: false })
  expect(await failure()).toBeNull()
  expect(existsSync(dir + '/ran')).toBe(false)

  await configure(command)
  expect(await pullWithoutNewCommit()).toMatchObject({ restarting: false })
  expect(existsSync(dir + '/ran')).toBe(false)
  expect(await pull()).toMatchObject({ restarting: true })
  expect(existsSync(dir + '/ran')).toBe(false)
  expect(await failure()).toMatchObject({ message: expect.stringContaining('再起動していません') })
  expect(await Bun.file(dir + '/ran').text()).toBe(checkout + '\n')
})

test('a failed command reports its exit code and the end of its error output', async () => {
  await configure(await script('restart', 'seq 1 30 >&2; exit 3'), false)
  expect((await request('POST', '/self-restart')).status).toBe(202)
  const { message, errorTail } = await failure()
  expect(message).toContain('3')
  expect(errorTail.split('\n')).toEqual(Array.from({ length: 10 }, (_, index) => `${index + 21}`))
})

test('outside a server environment, saved settings neither show nor restart', async () => {
  const command = await script('restart', `touch ${dir}/ran`)
  await configure(command)
  app = createApi(dir, { env: {} })
  expect(await (await request('GET', '/self-restart')).json()).toBeNull()
  expect((await configure(command)).status).toBe(400)
  expect((await request('POST', '/self-restart')).status).toBe(409)
  expect(await pull()).toMatchObject({ restarting: false })
  expect(await failure()).toBeNull()
  expect(existsSync(dir + '/ran')).toBe(false)
})

test('the page carries the revision the server reports', async () => {
  using server = Bun.serve({ ...createServer(dir), hostname: '127.0.0.1', port: 0 })
  const { revision } = await (await request('GET', '/revision')).json()
  expect(revision).toMatch(/^[0-9a-f]{7,}$/)
  expect(await (await fetch(server.url)).text()).toContain(`data-revision="${revision}"`)
})
