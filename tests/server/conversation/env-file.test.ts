import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
} from 'node:fs'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import {
  deleteEnvFile,
  readEnvFile,
  readEnvValue,
  writeEnvFile,
} from '../../../src/server/conversation/env-file'
import { createApi } from '../../../src/server/api'
import { createSandbox, submit } from '../../helpers'

let dir: string
let cwd: string
beforeEach(async () => {
  dir = await createSandbox()
  cwd = dir + '/sandbox'
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const envText = () => Bun.file(cwd + '/.env').text()

async function save(values: Record<string, string>) {
  const { version } = await readEnvFile(cwd, '.env')
  return writeEnvFile(cwd, '.env', {
    version,
    values: Object.entries(values).map(([key, value]) => ({ key, value })),
  })
}

test('listing withholds set values and reveals only the requested one', async () => {
  await Bun.write(
    cwd + '/.env',
    `# note\nPORT=3100 # web\nexport NAME="a b"\nEMPTY=\nPEM="-----BEGIN\nINNER=x\n-----END"\nLAST='q#1'\nPORT=3200\n`,
  )
  const file = await readEnvFile(cwd, '.env')
  expect(file.entries).toEqual([
    { key: 'PORT' },
    { key: 'NAME' },
    { key: 'EMPTY', value: '' },
    { key: 'PEM', multiline: true },
    { key: 'LAST' },
  ])
  expect(await readEnvValue(cwd, '.env', 'PORT')).toBe('3200')
  expect(await readEnvValue(cwd, '.env', 'NAME')).toBe('a b')
  expect(await readEnvValue(cwd, '.env', 'LAST')).toBe('q#1')
  await expect(readEnvValue(cwd, '.env', 'PEM')).rejects.toThrow()
  await expect(readEnvValue(cwd, '.env', 'INNER')).rejects.toThrow()
})

test('saving rewrites only the changed lines and keeps the file mode', async () => {
  await Bun.write(
    cwd + '/.env',
    '# note\r\nPORT=3100  # web\r\nexport KEY="old\\nline"\r\nURL=${HOST}/a\r\nPEM="x\r\ny"',
  )
  chmodSync(cwd + '/.env', 0o640)
  await save({ PORT: '3200', KEY: 'new\\nline', URL: '${HOST}/b', ADDED: "it's #1" })
  expect(await envText()).toBe(
    '# note\r\nPORT=3200  # web\r\nexport KEY="new\\nline"\r\nURL=${HOST}/b\r\nPEM="x\r\ny"\r\nADDED="it\'s #1"\r\n',
  )
  expect(statSync(cwd + '/.env').mode & 0o777).toBe(0o640)
  expect(readdirSync(cwd).toSorted()).toEqual(['.env', '.git'])
})

test('saved values are read back unchanged by this parser and by Bun', async () => {
  const values = {
    PLAIN: 'postgres://u:p@localhost:5432/db',
    QUERY: 'https://example.com/?a=1&b=2#top',
    SPACES: '  padded value  ',
    QUOTE: "it's",
    HASH: '#start',
    BLANK: '',
  }
  await save(values)
  for (const [key, value] of Object.entries(values))
    expect(await readEnvValue(cwd, '.env', key)).toBe(value)
  const script = `console.log(JSON.stringify(${JSON.stringify(Object.keys(values))}.map((key) => process.env[key])))`
  const output = await Bun.$`${process.execPath} -e ${script}`.cwd(cwd).json()
  expect(output).toEqual(Object.values(values))
  await save({ PLAIN: 'pa$word' })
  expect(await envText()).toContain("PLAIN='pa$word'\n")
  await expect(save({ PLAIN: `a'b"c` })).rejects.toThrow()
  await expect(save({ 'BAD KEY': 'x' })).rejects.toThrow()
})

test('a missing file is created from the example with owner-only access', async () => {
  await Bun.write(cwd + '/.env.example', '# database\nDATABASE_URL=\nPORT=3100\n')
  await Bun.write(cwd + '/.gitignore', '.env\n')
  expect(await readEnvFile(cwd, '.env')).toEqual({
    version: null,
    ignored: true,
    entries: [
      { key: 'DATABASE_URL', value: '' },
      { key: 'PORT', value: '3100' },
    ],
  })
  await save({ DATABASE_URL: 'demo' })
  expect(await envText()).toBe('# database\nDATABASE_URL=demo\nPORT=3100\n')
  expect(statSync(cwd + '/.env').mode & 0o777).toBe(0o600)
  await deleteEnvFile(cwd, '.env')
  expect(existsSync(cwd + '/.env')).toBe(false)
})

test('a new file that Git would track is excluded locally in every worktree', async () => {
  const excludeFile = cwd + '/.git/info/exclude'
  await Bun.write(cwd + '/apps/[web]/index.ts', '')
  await Bun.$`git add -A && git -c user.name=a -c user.email=a@example.com commit -qm a && git worktree add -q ${dir}/tree -b tree`
    .cwd(cwd)
    .quiet()
  await Bun.write(excludeFile, '# kept')
  const path = 'apps/[web]/.env'
  const values = [{ key: 'A', value: '1' }]
  const create = (root: string) => writeEnvFile(root, path, { version: null, values })
  const status = (root: string) => Bun.$`git status --porcelain`.cwd(root).text()

  expect((await readEnvFile(dir + '/tree', path)).ignored).toBe(false)
  expect((await create(dir + '/tree')).ignored).toBe(true)
  await create(cwd)
  await deleteEnvFile(cwd, path)
  await create(cwd)
  expect(await Bun.file(excludeFile).text()).toBe('# kept\n/apps/\\[web]/.env\n')
  expect(await status(cwd)).toBe('')
  expect(await status(dir + '/tree')).toBe('')
})

test('a file that cannot be excluded stays reported, and existing files are left alone', async () => {
  const excludeFile = cwd + '/.git/info/exclude'
  const original = await Bun.file(excludeFile).text()
  await Bun.write(cwd + '/.env', 'A=1\n')
  expect((await save({ A: '2' })).ignored).toBe(false)
  expect(await Bun.file(excludeFile).text()).toBe(original)

  await deleteEnvFile(cwd, '.env')
  rmSync(cwd + '/.git/info', { recursive: true })
  await Bun.write(cwd + '/.gitignore', '!.env\n')
  expect((await save({ A: '1' })).ignored).toBe(false)
  expect((await save({ A: '2' })).ignored).toBe(false)
  expect(await Bun.file(excludeFile).text()).toBe('/.env\n')
})

test('paths with line breaks are rejected before anything is written', async () => {
  const excludeFile = cwd + '/.git/info/exclude'
  await save({ A: '1' })
  const excluded = await Bun.file(excludeFile).text()
  const outside = dir + '/outside'
  const folder = `a\n${outside}\nb`
  mkdirSync(`${cwd}/${folder}`, { recursive: true })
  for (const path of [folder + '/.env', '.env.secret\n!.env', '.env.secret\r']) {
    await expect(
      writeEnvFile(cwd, path, { version: null, values: [{ key: 'A', value: '1' }] }),
    ).rejects.toMatchObject({ status: 400 })
    expect(existsSync(`${cwd}/${path}`)).toBe(false)
  }
  expect(existsSync(outside)).toBe(false)
  expect(await Bun.file(excludeFile).text()).toBe(excluded)
  expect((await readEnvFile(cwd, '.env')).ignored).toBe(true)
})

test('a name that ends with a space is excluded as it is', async () => {
  const created = await writeEnvFile(cwd, '.env.local ', { version: null, values: [] })
  expect(created.ignored).toBe(true)
  expect((await readEnvFile(cwd, '.env.local')).ignored).toBe(false)
})

test('changes made elsewhere stop a save', async () => {
  await Bun.write(cwd + '/.env', 'A=1\n')
  const { version } = await readEnvFile(cwd, '.env')
  await Bun.write(cwd + '/.env', 'A=1\nB=22\n')
  const values = [{ key: 'A', value: '3' }]
  await expect(writeEnvFile(cwd, '.env', { version, values })).rejects.toMatchObject({
    status: 409,
  })
  await expect(writeEnvFile(cwd, '.env', { version: null, values })).rejects.toMatchObject({
    status: 409,
  })
  expect(await envText()).toBe('A=1\nB=22\n')
})

test('only regular env files inside the workspace can be opened', async () => {
  await Bun.write(dir + '/outside/.env', 'SECRET=1')
  await Bun.write(cwd + '/.hidden/.env', 'SECRET=1')
  await Bun.write(cwd + '/secrets.json', '{}')
  await Bun.write(cwd + '/.env.example', 'A=1')
  symlinkSync(dir + '/outside', cwd + '/linked')
  symlinkSync(dir + '/outside/.env', cwd + '/.env')
  for (const path of [
    '.env',
    '../outside/.env',
    dir + '/outside/.env',
    'linked/.env',
    '.hidden/.env',
    '.git/config',
    'secrets.json',
    '.env.example',
    'missing/.env',
  ]) {
    await expect(readEnvFile(cwd, path)).rejects.toThrow()
    await expect(writeEnvFile(cwd, path, { version: null, values: [] })).rejects.toThrow()
    await expect(deleteEnvFile(cwd, path)).rejects.toThrow()
  }
  expect(await Bun.file(dir + '/outside/.env').text()).toBe('SECRET=1')
})

test('the API requires a session, rejects line breaks and withholds other credentials', async () => {
  await Bun.write(cwd + '/.env', 'A=1\n')
  await Bun.write(cwd + '/prod.env', 'A=1\n')
  const app = createApi(dir)
  const url = (route: string, path: string) =>
    `/conversation/${route}?` + new URLSearchParams({ agentId: 'codex', path })
  expect((await app.request(url('env-file', '.env'))).status).toBe(401)
  const registration = await submit(app, 'register')
  const headers = {
    cookie: registration.headers.get('set-cookie')!.split(';')[0]!,
    'Content-Type': 'application/json',
  }
  const send = (method: string, route: string, body?: unknown) =>
    app.request(url(route, '.env'), { method, headers, body: JSON.stringify(body) })
  const opened = await app.request(url('env-file', '.env'), { headers })
  expect(opened.headers.get('cache-control')).toBe('no-store')
  const { version } = await opened.json()
  const revealed = await send('POST', 'env-file/value', { key: 'A' })
  expect(await revealed.json()).toEqual({ value: '1' })
  const change = (value: unknown) =>
    send('PUT', 'env-file', { version, values: [{ key: 'A', value }] })
  expect((await change('x\nB=2')).status).toBe(400)
  expect((await change(1)).status).toBe(400)
  expect((await change('2')).status).toBe(200)
  expect((await change('3')).status).toBe(409)
  expect(await envText()).toBe('A=2\n')
  expect((await app.request(url('workspace-files', 'prod.env'), { headers })).status).toBe(404)
  expect((await send('DELETE', 'env-file')).status).toBe(200)
  expect(existsSync(cwd + '/.env')).toBe(false)
})
