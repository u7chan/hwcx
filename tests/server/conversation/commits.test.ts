import { rmSync } from 'node:fs'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { createApi } from '../../../src/server/api'
import { mentionedCommits } from '../../../src/server/conversation/commits'
import { authorized, createSandbox, submit, withoutIds } from '../../helpers'

let dir: string
let cwd: string
beforeEach(async () => {
  dir = await createSandbox()
  cwd = dir + '/sandbox'
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const git = (...args: string[]) =>
  Bun.$`git -C ${cwd} -c user.name=test -c user.email=test@example.org ${args}`.quiet()

async function commit(message: string, files: Record<string, string>) {
  for (const [path, text] of Object.entries(files)) await Bun.write(cwd + '/' + path, text)
  await git('add', '-A')
  await git('commit', '-qm', message)
  return (await git('rev-parse', '--short', 'HEAD')).text().trim()
}

async function signedIn() {
  const app = createApi(dir)
  const cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
  return (path: string, query: Record<string, string>) =>
    app.request(`/conversation/${path}?` + new URLSearchParams({ agentId: 'codex', ...query }), {
      headers: { cookie },
    })
}

test('replies link only quoted hashes of commits in the workspace', async () => {
  const first = await commit('first', { 'a.ts': 'a\n' })
  const blob = (await git('rev-parse', 'HEAD:a.ts')).text().trim()
  const second = await commit('second', { 'a.ts': 'b\n' })
  const reply = (text: string) => ({ role: 'assistant' as const, text, timestampMs: null })
  const messages = [
    reply(`\`${first}\` を確認、${second}、\`deadbee\`、\`${blob}\`、\`${first}\``),
    { ...reply(`\`${first}\``), role: 'user' as const },
    reply(`\`${second}\`、\`${first}\``),
    reply('無関係な `60f946aac7ea6d462c6b8319`'),
  ]
  const app = createApi(dir, {
    getHistory: async () => ({
      messages,
      modelInfo: null,
      threadPrefix: 'active',
      working: false,
      blocked: false,
    }),
  })
  const response = await authorized(app, '/conversation/history?agentId=codex')
  expect(withoutIds((await response.json()).messages)).toEqual([
    { ...messages[0], commits: [first] },
    messages[1],
    { ...messages[2], commits: [second, first] },
    messages[3],
  ])
  expect(await mentionedCommits(dir, messages)).toEqual([])
})

test('a commit lists its files and diffs each against its parent', async () => {
  const request = await signedIn()
  const root = await commit('first', {
    'a.ts': 'a\nb\nc\n',
    'gone.ts': 'gone\n',
    '.env': 'KEY=1\n',
  })
  await git('rm', '-q', '--cached', '.env')
  await Bun.write(cwd + '/.gitignore', '.env\n')
  const second = await commit('second change', { 'a.ts': 'a\nB\nc\n', 'new.ts': 'new\n' })
  await git('rm', '-q', 'gone.ts')
  await git('commit', '-qm', 'remove')
  const removal = (await git('rev-parse', 'HEAD')).text().trim()

  const summary = await request('commits', { hash: second })
  const [fullHash, committedAt] = (await git('show', '-s', '--format=%H %ct', second))
    .text()
    .trim()
    .split(' ')
  expect(await summary.json()).toEqual({
    hash: fullHash,
    committedAtMs: Number(committedAt) * 1000,
    author: 'test',
    subject: 'second change',
    files: [
      { path: '.gitignore', change: 'A' },
      { path: 'a.ts', change: 'M' },
      { path: 'new.ts', change: 'A' },
    ],
  })
  const diff = await request('commit-diff', { hash: second, path: 'a.ts' })
  expect(await diff.text()).toBe('@@ -1,3 +1,3 @@\n a\n-b\n+B\n c\n')
  expect(diff.headers.get('content-type')).toStartWith('text/plain')
  expect(await (await request('commit-diff', { hash: root, path: 'a.ts' })).text()).toBe(
    '@@ -0,0 +1,3 @@\n+a\n+b\n+c\n',
  )
  expect((await (await request('commits', { hash: root })).json()).files).toEqual([
    { path: 'a.ts', change: 'A' },
    { path: 'gone.ts', change: 'A' },
  ])
  expect((await request('commit-diff', { hash: root, path: '.env' })).status).toBe(404)
  expect((await (await request('commits', { hash: removal })).json()).files).toEqual([
    { path: 'gone.ts', change: 'D' },
  ])
  expect(await (await request('commit-diff', { hash: removal, path: 'gone.ts' })).text()).toBe(
    '@@ -1 +0,0 @@\n-gone\n',
  )
  expect((await request('commits', { hash: 'deadbee' })).status).toBe(404)
  expect((await request('commits', { hash: 'HEAD' })).status).toBe(400)
  expect((await request('commit-diff', { hash: second, path: '' })).status).toBe(400)
})

test('commits need a signed-in user', async () => {
  const app = createApi(dir)
  for (const path of [
    'commits?agentId=codex&hash=abcdef0',
    'commit-diff?agentId=codex&hash=abcdef0&path=a',
  ])
    expect((await app.request('/conversation/' + path)).status).toBe(401)
})
