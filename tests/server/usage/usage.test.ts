import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { createApi } from '../../../src/server/api'
import { parseAgyUsage, readAgyUsage } from '../../../src/server/usage/agy'
import { parseClaudeUsage, readClaudeUsage } from '../../../src/server/usage/claude'
import { parseCodexUsage } from '../../../src/server/usage/codex'
import { createLatestVersions } from '../../../src/server/usage/latest-version'
import { createUsage } from '../../../src/server/usage/usage'
import { submit } from '../../helpers'

const at = Date.parse('2026-12-30T12:00:00Z')
const claudeOutput = (session: string, week: string) =>
  JSON.stringify({
    result: `Usage\nCurrent session: ${session}\nCurrent week (all models): ${week}`,
  })
const result = (stdout: string, exitCode = 0, stderr = '') => ({ stdout, exitCode, stderr })

test('Claude usage reads both windows and resolves reset times across the year end', () => {
  expect(
    parseClaudeUsage(
      claudeOutput(
        '54% used · 4h 51m of 5h · resets Dec 30, 4:50pm (UTC)',
        '85.5% used · day 1 of 7 · resets Jan 5, 12am (UTC)',
      ),
      at,
    ),
  ).toEqual({
    fiveHour: { percent: 54, resetsAt: Date.parse('2026-12-30T16:50:00Z') },
    week: { percent: 85.5, resetsAt: Date.parse('2027-01-05T00:00:00Z') },
  })
  expect(
    parseClaudeUsage(claudeOutput('1% used', '2% used · resets Dec 1, 9pm (UTC)'), at),
  ).toEqual({
    fiveHour: { percent: 1, resetsAt: null },
    week: { percent: 2, resetsAt: null },
  })
  expect(() => parseClaudeUsage(claudeOutput('changed', '2% used'), at)).toThrow()
})

test('Claude usage is skipped without a subscription login', async () => {
  const commands: string[] = []
  for (const auth of [{ loggedIn: false }, { loggedIn: true, authMethod: 'apiKey' }]) {
    const usage = await readClaudeUsage(async (...command) => {
      commands.push(command.join(' '))
      return result(JSON.stringify(auth), 1)
    })
    expect(usage).toBeNull()
  }
  expect(commands).toEqual(Array(2).fill('claude auth status --json'))
})

test('agy usage reads the Claude windows apart from the Gemini ones', async () => {
  const output = (buckets: object[]) =>
    JSON.stringify({ command: { data: { groups: [{ buckets }] } } })
  const weekly = {
    id: 'gemini-weekly',
    remaining_fraction: 0.75,
    reset_time: '2027-01-02T00:00:00Z',
  }
  const thirdParty = { id: '3p-5h', remaining_fraction: 0 }
  const gemini = {
    fiveHour: 'unlimited' as const,
    week: { percent: 25, resetsAt: Date.parse('2027-01-02T00:00:00Z') },
  }
  expect(parseAgyUsage(output([weekly]))).toEqual(gemini)
  expect(parseAgyUsage(output([{ id: '3p-5h' }, weekly]))).toEqual(gemini)
  expect(parseAgyUsage(output([thirdParty, weekly]))).toEqual({
    ...gemini,
    claudeInAgy: { fiveHour: { percent: 100, resetsAt: null }, week: 'unlimited' },
  })
  expect(() => parseAgyUsage(output([thirdParty]))).toThrow()
  expect(() => parseAgyUsage(output([{ id: 'gemini-5h' }]))).toThrow()
  const signedOut = result('', 1, 'Please sign in to view available models.')
  expect(await readAgyUsage(async () => signedOut)).toBeNull()
})

test('Codex windows are told apart by their length', () => {
  const window = (windowDurationMins: number, usedPercent: number) => ({
    windowDurationMins,
    usedPercent,
    resetsAt: 1_800_000_000,
  })
  expect(
    parseCodexUsage({ rateLimits: { primary: window(10080, 9), secondary: window(300, 62) } }),
  ).toEqual({
    fiveHour: { percent: 62, resetsAt: 1_800_000_000_000 },
    week: { percent: 9, resetsAt: 1_800_000_000_000 },
  })
  expect(
    parseCodexUsage({ rateLimits: { primary: window(10080, 9), secondary: null } }).fiveHour,
  ).toBe('unlimited')
  expect(() =>
    parseCodexUsage({ rateLimits: { primary: window(43200, 9), secondary: null } }),
  ).toThrow()
})

test('usage keeps its refresh intervals, joins running reads and keeps the last value on failure', async () => {
  let time = 0
  let reads = 0
  let claude: () => Promise<{ fiveHour: 'unlimited'; week: 'unlimited' }> = async () => ({
    fiveHour: 'unlimited',
    week: 'unlimited',
  })
  const usage = createUsage(
    {
      claude: () => {
        reads++
        return claude()
      },
      codex: async () => null,
      agy: async () => {
        throw Object.assign(new Error(), { code: 'ENOENT' })
      },
    },
    () => time,
    async () => result('2.1.353 (Claude Code)\n'),
    async () => null,
  )
  const [first, joined] = await Promise.all([usage.refresh(false), usage.refresh(true)])
  expect(first).toEqual([
    {
      provider: 'claude',
      version: '2.1.353',
      updateVersion: null,
      failed: false,
      fiveHour: 'unlimited',
      week: 'unlimited',
      fetchedAt: 0,
    },
  ])
  expect(joined).toEqual(first)
  expect(reads).toBe(1)
  time = 59_000
  await usage.refresh(true)
  expect(reads).toBe(1)
  claude = async () => {
    throw new Error()
  }
  time = 60_000
  await usage.refresh(false)
  expect(reads).toBe(1)
  expect(await usage.refresh(true)).toEqual([{ ...first![0]!, failed: true }])
  expect(reads).toBe(2)
  time = 60_000 + 10 * 60_000 - 1
  await usage.refresh(false)
  expect(reads).toBe(2)
  time++
  await usage.refresh(false)
  expect(reads).toBe(3)
})

test('usage caches CLI versions independently of version command failures', async () => {
  const windows = async () => ({ fiveHour: 'unlimited', week: 'unlimited' }) as const
  const commands: string[] = []
  const usage = createUsage(
    { claude: windows, codex: windows, agy: windows },
    () => 0,
    async (provider, ...args) => {
      commands.push([provider, ...args].join(' '))
      if (provider === 'claude') throw new Error()
      return result(provider === 'codex' ? 'codex-cli 0.179.0' : '1.6.1')
    },
    async () => null,
  )
  await usage.refresh(false)
  await usage.refresh(true)
  expect(commands).toEqual(['claude --version', 'codex --version', 'agy --version'])
  expect(usage.list().map(({ version, failed }) => [version, failed])).toEqual([
    [null, false],
    ['0.179.0', false],
    ['1.6.1', false],
  ])
})

test('usage reports a latest version only when it is newer than the installed one', async () => {
  const windows = async () => ({ fiveHour: 'unlimited', week: 'unlimited' }) as const
  const installed = { claude: '2.1.99', codex: 'codex-cli 0.181.0', agy: '1.6.4' }
  const latest = { claude: '2.1.100', codex: '0.180.0', agy: null }
  const usage = createUsage(
    { claude: windows, codex: windows, agy: windows },
    () => 0,
    async (provider) => result(installed[provider as keyof typeof installed]),
    async (provider) => latest[provider],
  )
  expect((await usage.refresh(false)).map(({ updateVersion }) => updateVersion)).toEqual([
    '2.1.100',
    null,
    null,
  ])
})

test('latest versions are cached and survive failed or malformed responses', async () => {
  let time = 0
  let requests = 0
  let load = async (): Promise<unknown> => '1.0.0'
  const read = createLatestVersions(
    () => time,
    () => {
      requests++
      return load()
    },
  )
  expect(await read('claude')).toBe('1.0.0')
  time = 3 * 60 * 60_000 - 1
  expect(await read('claude')).toBe('1.0.0')
  expect(requests).toBe(1)
  time++
  load = async () => {
    throw new Error()
  }
  expect(await read('claude')).toBe('1.0.0')
  load = async () => '<html>'
  expect(await read('claude')).toBe('1.0.0')
  expect(await read('codex')).toBeNull()
  load = async () => '1.1.0'
  expect(await read('claude')).toBe('1.1.0')
})

test('usage routes require a login', async () => {
  const dir = mkdtempSync(tmpdir() + '/hwcx-usage-test-')
  try {
    const requests: boolean[] = []
    const app = createApi(dir, {
      usage: {
        list: () => [],
        refresh: async (manual) => {
          requests.push(manual)
          return []
        },
      },
    })
    const refresh = (headers: Record<string, string>) =>
      app.request('/usage/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ manual: true }),
      })
    expect((await app.request('/usage')).status).toBe(401)
    expect((await refresh({})).status).toBe(401)
    expect(requests).toEqual([])
    const cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
    expect((await app.request('/usage', { headers: { cookie } })).status).toBe(200)
    expect((await refresh({ cookie })).status).toBe(200)
    expect(requests).toEqual([true])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
