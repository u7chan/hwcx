import { rmSync } from 'node:fs'
import { afterEach, beforeEach, expect, jest, test } from 'bun:test'
import { createApi } from '../../../src/server/api'
import type { Message } from '../../../src/server/conversation/history'
import { PullRequests } from '../../../src/server/conversation/pull-request'
import { createSandbox, submit } from '../../helpers'

const repository = 'https://github.com/example/acme'
let dir: string
let cwd: string
beforeEach(async () => {
  dir = await createSandbox()
  cwd = dir + '/sandbox'
  await git('commit', '-qm', 'first', '--allow-empty')
  await git('remote', 'add', 'origin', 'git@github.com:example/acme.git')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const git = (...args: string[]) =>
  Bun.$`git -C ${cwd} -c user.name=test -c user.email=test@example.org ${args}`.quiet()

const reply = (text: string, role: Message['role'] = 'assistant'): Message => ({
  role,
  text,
  timestampMs: null,
})

function fakeGitHub(
  branches: Record<string, unknown[]>,
  numbers: Record<string, unknown> = {},
  messages: Message[] = [],
) {
  const asked: string[] = []
  const pullRequests = new PullRequests(async (args) => {
    const target = args[1] === 'list' ? args[args.indexOf('--head') + 1]! : args[2]!
    asked.push(target)
    if (args[1] === 'list') return branches[target] ?? []
    if (!numbers[target]) throw new Error('not found')
    return numbers[target]
  })
  const find = (refresh = false) => pullRequests.find(cwd, async () => messages, refresh)
  return { pullRequests, asked, find }
}

const mergedAt = '2026-01-02T03:04:05Z'

const item = (number: number, state = 'OPEN', isCrossRepository = false) => ({
  number,
  state,
  mergedAt: state === 'MERGED' ? mergedAt : null,
  isCrossRepository,
  headRefOid: 'commit-' + number,
})

test('the pushed branch name is looked up before the local one, skipping closed and fork pull requests', async () => {
  await git('switch', '-qc', 'local')
  await git('config', 'branch.local.merge', 'refs/heads/feat/pushed')
  const { asked, find } = fakeGitHub({
    'feat/pushed': [item(9, 'OPEN', true), item(8, 'CLOSED'), item(7, 'MERGED')],
    local: [item(1)],
  })
  expect(await find()).toEqual({
    number: 7,
    url: repository + '/pull/7',
    mergedAtMs: Date.parse(mergedAt),
    headCommit: 'commit-7',
  })
  expect(asked).toEqual(['feat/pushed'])
})

test('the default branch is never looked up and the last mention in a reply is used instead', async () => {
  const { asked, find } = fakeGitHub({ main: [item(1)] }, { 5: item(5), 6: item(6) }, [
    reply(`${repository}/pull/4`),
    reply(`${repository}/pull/6 の次に [#5](https://github.com/Example/Acme/pull/5)`),
    reply(`https://github.com/example/acme-other/pull/3`),
    reply(`${repository}/pull/2`, 'user'),
  ])
  expect(await find()).toEqual({
    number: 5,
    url: repository + '/pull/5',
    mergedAtMs: null,
    headCommit: 'commit-5',
  })
  expect(asked).toEqual(['5'])
  await git('switch', '-qc', 'topic')
  await git('config', 'branch.topic.merge', 'refs/heads/main')
  await find()
  expect(asked).toEqual(['5', 'topic'])
})

test('closed mentions and repositories outside GitHub show nothing', async () => {
  const messages = [reply(`${repository}/pull/5`)]
  const { asked, find } = fakeGitHub({}, { 5: item(5, 'CLOSED') }, messages)
  expect(await find()).toBeNull()
  await git('remote', 'set-url', 'origin', 'git@example.org:example/acme.git')
  expect(await find(true)).toBeNull()
  expect(asked).toEqual(['5'])
})

test('concurrent lookups share a gh call and can retry after it fails', async () => {
  await git('switch', '-qc', 'topic')
  let calls = 0
  const first = Promise.withResolvers<unknown[]>()
  const pullRequests = new PullRequests(async () => (++calls === 1 ? first.promise : [item(2)]))
  const find = () => pullRequests.findOnBranch(cwd, false)
  const requests = Promise.allSettled([find(), find()])
  first.reject(new Error('temporary failure'))
  expect((await requests).map(({ status }) => status)).toEqual(['rejected', 'rejected'])
  expect(calls).toBe(1)
  expect(await find()).toMatchObject({ number: 2 })
  expect(await find()).toMatchObject({ number: 2 })
  expect(calls).toBe(2)
})

test('a slow lookup cannot overwrite a more recent forced refresh', async () => {
  await git('switch', '-qc', 'topic')
  let calls = 0
  const first = Promise.withResolvers<unknown[]>()
  const pullRequests = new PullRequests(async () => (++calls === 1 ? first.promise : [item(2)]))
  const older = pullRequests.findOnBranch(cwd, false)
  expect(await pullRequests.findOnBranch(cwd, true)).toMatchObject({ number: 2 })
  first.resolve([item(1)])
  expect(await older).toMatchObject({ number: 1 })
  expect(await pullRequests.findOnBranch(cwd, false)).toMatchObject({ number: 2 })
  expect(calls).toBe(2)
})

test('mentioned pull requests share a lookup until the cache expires', async () => {
  const { asked, find } = fakeGitHub({}, { 5: item(5) }, [reply(repository + '/pull/5')])
  jest.useFakeTimers()
  try {
    const results = await Promise.all([find(), find()])
    expect(results.map((result) => result?.number)).toEqual([5, 5])
    jest.advanceTimersByTime(59_999)
    await find()
    expect(asked).toEqual(['5'])
    jest.advanceTimersByTime(1)
    await find()
    expect(asked).toEqual(['5', '5'])
  } finally {
    jest.useRealTimers()
  }
})

test('GET /conversation/pull-request caches results until refreshed and reports gh failures', async () => {
  await git('switch', '-qc', 'topic')
  const branches: Record<string, unknown[]> = { topic: [item(3)] }
  const { asked, pullRequests } = fakeGitHub(branches, {}, [])
  const messages = [reply(`${repository}/pull/404`)]
  const app = createApi(dir, {
    pullRequests,
    getHistory: async () => ({
      messages,
      modelInfo: null,
      threadPrefix: 'thread',
      working: false,
      blocked: false,
    }),
  })
  const path = '/conversation/pull-request?agentId=codex'
  expect((await app.request(path)).status).toBe(401)
  const cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
  const request = (query = '') => app.request(path + query, { headers: { cookie } })
  const open = {
    pullRequest: {
      number: 3,
      url: repository + '/pull/3',
      mergedAtMs: null,
      headCommit: 'commit-3',
    },
  }
  expect(await (await request()).json()).toEqual(open)
  branches.topic = [item(3, 'MERGED')]
  expect(await (await request()).json()).toEqual(open)
  expect(await (await request('&refresh=1')).json()).toMatchObject({
    pullRequest: { mergedAtMs: Date.parse(mergedAt) },
  })
  messages.push({ ...reply('次の依頼', 'user'), timestampMs: Date.parse(mergedAt) + 1 })
  expect(await (await request()).json()).toEqual({ pullRequest: null })
  expect(asked).toEqual(['topic', 'topic'])
  branches.topic = []
  expect((await request('&refresh=1')).status).toBe(503)
})
