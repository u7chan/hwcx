import { mkdirSync, rmSync } from 'node:fs'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { createApi } from '../../../src/server/api'
import { authorized, createSandbox } from '../../helpers'

let dir: string
let cwd: string
beforeEach(async () => {
  dir = await createSandbox()
  cwd = dir + '/sandbox'
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const git = (...args: string[]) =>
  Bun.$`git -C ${cwd} -c user.name=test -c user.email=test@example.org -c protocol.file.allow=always ${args}`.quiet()

async function write(...paths: string[]) {
  for (const path of paths) await Bun.write(cwd + '/' + path, path)
}

async function listFiles() {
  const response = await authorized(createApi(dir), '/conversation/workspace-tree?agentId=codex')
  const { files } = await response.json()
  return Object.fromEntries(
    files.map(({ path, change }: { path: string; change?: string }) => [path, change ?? '']),
  )
}

test('the file list marks changes and leaves out ignored, deleted and untracked hidden files', async () => {
  await Bun.write(cwd + '/.gitignore', 'dist/\n')
  await write('same.ts', 'docs/計画 1.md', 'gone.ts', 'staged-gone.ts', 'old.ts', '.github/ci.yml')
  await git('add', '-A')
  await git('commit', '-qm', 'first')
  await Bun.write(cwd + '/docs/計画 1.md', 'changed')
  rmSync(cwd + '/gone.ts')
  await git('rm', '-q', 'staged-gone.ts')
  await git('mv', 'old.ts', 'renamed.ts')
  await write('added.ts', 'new/one.ts', 'dist/out.js', '.env', 'new/.secret/key')
  await git('add', 'added.ts')
  expect(await listFiles()).toEqual({
    '.github/ci.yml': '',
    '.gitignore': '',
    'added.ts': 'A',
    'docs/計画 1.md': 'M',
    'new/one.ts': 'U',
    'renamed.ts': 'A',
    'same.ts': '',
  })
})

test('the file list marks conflicts once and leaves out nested repositories', async () => {
  await write('shared.ts')
  await git('add', '-A')
  await git('commit', '-qm', 'first')
  await git('switch', '-qc', 'topic')
  await Bun.write(cwd + '/shared.ts', 'topic')
  await git('commit', '-qam', 'topic')
  await git('switch', '-q', 'main')
  await Bun.write(cwd + '/shared.ts', 'main')
  await git('commit', '-qam', 'main')
  await git('merge', 'topic').nothrow()
  mkdirSync(cwd + '/nested')
  await Bun.$`git init -q ${cwd}/nested`
  await Bun.$`git -C ${cwd}/nested -c user.name=test -c user.email=test@example.org commit -qm nested --allow-empty`
  expect(await listFiles()).toEqual({ 'shared.ts': '!' })
})

test('the file list needs a signed-in user', async () => {
  const path = '/conversation/workspace-tree?agentId=codex'
  expect((await createApi(dir).request(path)).status).toBe(401)
})
