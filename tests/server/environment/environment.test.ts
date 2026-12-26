import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { createApi } from '../../../src/server/api'
import { createSandbox, submit } from '../../helpers'

const command = import.meta.dir + '/../../../bin/hwcx-env'

let home: string
let dir: string
let repository: string
let send: (method: string, path: string, body?: unknown) => Promise<Response>

beforeEach(async () => {
  home = await createSandbox()
  dir = home + '/.local/state/hwcx'
  repository = home + '/sandbox'
  mkdirSync(dir, { recursive: true })
  mkdirSync(repository + '/apps/web/src', { recursive: true })
  await Bun.write(dir + '/projects.json', JSON.stringify([{ id: 'sandbox', path: repository }]))
  const app = createApi(dir)
  const cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
  send = async (method, path, body) =>
    app.request(path, {
      method,
      headers: { 'Content-Type': 'application/json', cookie },
      body: JSON.stringify(body),
    })
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

async function add(variable: {
  key: string
  value: string
  secret?: boolean
  projectId?: string
  folder?: string
}) {
  const response = await send('POST', '/environment', { folder: '', secret: false, ...variable })
  return { status: response.status, ...(await response.json()) }
}

async function run(cwd: string, args: string[], env: Record<string, string> = {}) {
  const child = Bun.spawn([command, ...args], {
    cwd,
    env: { PATH: process.env.PATH, HOME: home, ...env },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])
  return { stdout, stderr, exitCode }
}

test('secrets are stored encrypted and never returned', async () => {
  const { variables } = await add({ key: 'TOKEN', value: ' secret-value-1\n', secret: true })
  expect(variables).toEqual([{ id: expect.any(String), folder: '', key: 'TOKEN', secret: true }])
  expect((await add({ key: 'PORT', value: '3000' })).variables[1].value).toBe('3000')

  for (const file of ['environment.json', 'environment-key.json']) {
    expect(readFileSync(`${dir}/${file}`, 'utf8')).not.toContain('secret-value-1')
    expect(statSync(`${dir}/${file}`).mode & 0o777).toBe(0o600)
  }
  expect(await (await send('GET', '/environment')).text()).not.toContain('secret-value-1')
  expect((await run(home, ['--', 'sh', '-c', 'test "$TOKEN" = secret-value-1'])).exitCode).toBe(0)
})

test('invalid, duplicate and browser-exposed keys are rejected', async () => {
  for (const variable of [
    { key: '1A', value: 'a' },
    { key: 'A-B', value: 'a' },
    { key: 'A', value: ' \n' },
    { key: 'A', value: 'a'.repeat(8193) },
    { key: 'A', value: 'a', folder: 'apps' },
    { key: 'A', value: 'a', folder: '../apps', projectId: 'sandbox' },
    { key: 'A', value: 'a', folder: '/apps', projectId: 'sandbox' },
    { key: 'A', value: 'a', folder: 'apps/', projectId: 'sandbox' },
    ...['VITE_', 'VUE_APP_', 'GATSBY_'].map((prefix) => ({
      key: prefix + 'TOKEN',
      value: 'a',
      secret: true,
    })),
  ])
    expect((await add(variable)).status).toBe(400)
  expect((await add({ key: 'A', value: 'a', projectId: 'unknown' })).status).toBe(404)
  expect((await add({ key: 'VITE_TITLE', value: 'a' })).status).toBe(200)
  expect((await add({ key: 'VITE_TITLE', value: 'b' })).status).toBe(409)
  expect((await add({ key: 'VITE_TITLE', value: 'b', projectId: 'sandbox' })).status).toBe(200)
})

test('a variable is changed without revealing or losing its secret, then removed', async () => {
  const [secret, plain] = [
    ...(await add({ key: 'TOKEN', value: 'secret-value-1', secret: true, projectId: 'sandbox' }))
      .variables,
    ...(await add({ key: 'PORT', value: '3000', projectId: 'sandbox' })).variables.slice(1),
  ]
  const change = (id: string, body: object) => send('PUT', '/environment/' + id, body)
  expect((await change(plain.id, { folder: '', key: 'PORT', value: '' })).status).toBe(400)
  expect((await change(plain.id, { folder: '', key: 'TOKEN', value: 'a' })).status).toBe(409)
  for (const key of ['VITE_A', 'VUE_APP_A', 'GATSBY_A'])
    expect((await change(secret.id, { folder: '', key })).status).toBe(400)
  expect((await change('unknown', { folder: '', key: 'A', value: 'a' })).status).toBe(404)

  expect((await change(secret.id, { folder: 'apps', key: 'RENAMED' })).status).toBe(200)
  const check = (value: string) =>
    run(repository + '/apps', ['--', 'sh', '-c', `test "$RENAMED" = ${value}`])
  expect((await check('secret-value-1')).exitCode).toBe(0)
  await change(secret.id, { folder: 'apps', key: 'RENAMED', value: 'secret-value-2' })
  expect((await check('secret-value-2')).exitCode).toBe(0)

  const removed = await send('DELETE', '/environment/' + secret.id)
  expect(await removed.json()).toEqual({ variables: [plain] })
})

test('the nearest folder wins in every worktree and the shell wins over all', async () => {
  await add({ key: 'NAME', value: 'global' })
  await add({ key: 'NAME', value: 'web', projectId: 'sandbox', folder: 'apps/web' })
  await add({ key: 'NAME', value: 'project', projectId: 'sandbox' })
  await add({ key: 'NAME', value: 'apps', projectId: 'sandbox', folder: 'apps' })
  await Bun.write(repository + '/apps/web/src/index.ts', '')
  await Bun.write(repository + '/apps/website/index.ts', '')
  await Bun.$`git add -A && git -c user.name=a -c user.email=a@example.com commit -qm a && git worktree add -q ${home}/tree -b tree`
    .cwd(repository)
    .quiet()

  const name = async (cwd: string) => (await run(cwd, ['--', 'printenv', 'NAME'])).stdout.trim()
  expect(await name(home)).toBe('global')
  for (const root of [repository, home + '/tree']) {
    expect(await name(root)).toBe('project')
    expect(await name(root + '/apps/website')).toBe('apps')
    expect(await name(root + '/apps/web/src')).toBe('web')
  }

  const overridden = await run(repository, ['--', 'printenv', 'NAME'], { NAME: 'shell' })
  expect(overridden.stdout).toBe('shell\n')
  expect(overridden.stderr).toContain('NAME')
})

test("the app's .env and bunfig.toml do not affect hwcx-env itself", async () => {
  await add({ key: 'NAME', value: 'registered' })
  await Bun.write(repository + '/.env', 'NAME=dotenv\nONLY_DOTENV=1\n')
  await Bun.write(repository + '/bunfig.toml', 'preload = ["./preload.ts"]')
  await Bun.write(repository + '/preload.ts', 'console.log("preloaded")')
  const printed = await run(repository, ['--', 'sh', '-c', 'echo "$NAME:$ONLY_DOTENV"'])
  expect(printed).toEqual({ stdout: 'registered:\n', stderr: '', exitCode: 0 })
})

test('secrets are masked in both outputs even when split, and other bytes are kept', async () => {
  await add({ key: 'TOKEN', value: 'secret-value-1', secret: true })
  await add({ key: 'LONGER', value: 'secret-value-1-longer', secret: true })
  await add({ key: 'PEM', value: '-----BEGIN-----\nabcdefghijkl\n--', secret: true })
  await add({ key: 'SHORT', value: 'abc', secret: true })
  const script = `
    printf 'start secret-'; sleep 0.1; printf 'value-1'; sleep 0.1; printf ' secret-value-1'
    sleep 0.1; printf -- '-longer secret-'; sleep 0.1; printf 'x\\n'
    echo "$PEM" | tail -n 2; echo "$SHORT"; printf '\\377\\000\\n'; echo "$TOKEN" >&2; exit 7`
  const { stderr, exitCode } = await run(home, ['--', 'sh', '-c', script])
  expect({ stderr, exitCode }).toEqual({ stderr: '[REDACTED]\n', exitCode: 7 })

  const child = Bun.spawnSync([command, 'sh', '-c', script], {
    cwd: home,
    env: { PATH: process.env.PATH, HOME: home },
  })
  expect(child.stdout.toString('latin1')).toBe(
    'start [REDACTED] [REDACTED] secret-x\n[REDACTED]\n--\nabc\n\xff\0\n',
  )
})

test('a command does not start when its secret cannot be decrypted', async () => {
  await add({ key: 'TOKEN', value: 'secret-value-1', secret: true })
  rmSync(dir + '/environment-key.json')
  const failed = await run(home, ['--', 'echo', 'started'])
  expect(failed.exitCode).toBe(1)
  expect(failed.stdout).toBe('')
  expect(failed.stderr).toContain('TOKEN')
  expect((await run(home, ['--', 'echo', 'started'], { TOKEN: 'a' })).exitCode).toBe(0)
})

test('keys that match built-in object properties are passed like any other key', async () => {
  const keys = ['constructor', 'toString', '__proto__']
  for (const [index, key] of keys.entries())
    await add({ key, value: 'registered-' + key, secret: index > 0 })
  const lengths = keys.map((key) => `printenv ${key} | wc -c`).join('; ')
  const { stdout, stderr } = await run(home, ['--', 'sh', '-c', lengths])
  expect(stdout.trim().split(/\s+/).map(Number)).toEqual(
    keys.map((key) => `registered-${key}\n`.length),
  )
  expect(stderr).toBe('')
})

test('list shows names and scopes without secret values', async () => {
  await add({ key: 'TOKEN', value: 'secret-value-1', secret: true })
  await add({ key: 'PORT', value: '3000', projectId: 'sandbox', folder: 'apps' })
  expect((await run(repository + '/apps', ['list'])).stdout).toBe(
    'TOKEN\tsecret\tglobal\nPORT="3000"\tvariable\tproject:apps\n',
  )
  expect((await run(home, [])).exitCode).toBe(2)
  expect((await run(home, ['--', 'missing-command'])).exitCode).toBe(127)
})

test('stopping hwcx-env stops the command', async () => {
  await add({ key: 'TOKEN', value: 'secret-value-1', secret: true })
  const child = Bun.spawn([command, '--', 'sh', '-c', 'echo $$; exec sleep 30'], {
    cwd: home,
    env: { PATH: process.env.PATH, HOME: home },
    stdout: 'pipe',
  })
  const { value } = await child.stdout.getReader().read()
  child.kill('SIGTERM')
  expect(await child.exited).toBe(143)
  expect(() => process.kill(Number(new TextDecoder().decode(value)), 0)).toThrow()
})

test('folders with apps, their parents and example keys are suggested from every worktree', async () => {
  await Bun.write(repository + '/apps/web/package.json', '{}')
  await Bun.write(
    repository + '/apps/web/.env.example',
    '# note\nDATABASE_URL=\nexport PORT=3000\n',
  )
  await Bun.write(repository + '/docs/index.md', '')
  await Bun.$`git add -A && git -c user.name=a -c user.email=a@example.com commit -qm a && git worktree add -q ${home}/tree -b tree`
    .cwd(repository)
    .quiet()
  await Bun.write(home + '/tree/apps/new/pyproject.toml', '')

  const response = await send('GET', '/projects/sandbox/environment-folders')
  expect(await response.json()).toEqual({
    folders: [
      { path: '', exampleKeys: [] },
      { path: 'apps', exampleKeys: [] },
      { path: 'apps/new', exampleKeys: [] },
      { path: 'apps/web', exampleKeys: ['DATABASE_URL', 'PORT'] },
    ],
  })
  expect((await send('GET', '/projects/unknown/environment-folders')).status).toBe(404)
})

test('unregistering a project removes its variables only', async () => {
  await add({ key: 'A', value: 'a' })
  await add({ key: 'A', value: 'b', projectId: 'sandbox' })
  expect((await send('DELETE', '/projects/sandbox')).status).toBe(200)
  const { variables } = await (await send('GET', '/environment')).json()
  expect(variables).toEqual([
    { id: expect.any(String), folder: '', key: 'A', secret: false, value: 'a' },
  ])
})
