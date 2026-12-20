import { expect, test } from 'bun:test'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import type { McpServer } from '../../../src/shared/mcp'
import { createApi } from '../../../src/server/api'
import { builtinMcpServer, createMcp } from '../../../src/server/mcp/mcp'
import { tools as messagingTools } from '../../../src/server/messaging/mcp'
import { submit } from '../../helpers'

test('builtin hwcx server shares tool definitions from messaging mcp', () => {
  const builtin = builtinMcpServer()
  expect(builtin.name).toBe('hwcx')
  expect(builtin.source).toBe('builtin')
  expect(builtin.status).toBe('enabled')
  expect(builtin.tools?.map((tool) => tool.name)).toEqual([
    'list_agents',
    'request',
    'respond',
    'notify',
  ])
  expect(builtin.tools).toEqual(
    messagingTools.map(({ name, description }) => ({ name, description })),
  )
})

test('createMcp runs readers in an empty directory under dir, sorts by source, and keeps duplicate hwcx', async () => {
  const dir = mkdtempSync(tmpdir() + '/hwcx-mcp-test-')
  try {
    let observedCwd = ''
    let entriesInsideCwd: string[] = []
    const mcp = createMcp(dir, {
      readers: {
        codex: async (cwd) => {
          observedCwd = cwd
          entriesInsideCwd = readdirSync(cwd)
          return [
            { name: 'App', source: 'connector', status: 'connected', tools: [] },
            { name: 'plug', source: 'plugin', status: 'enabled' },
            { name: 'hwcx', source: 'user', status: 'connected', tools: [{ name: 'ext' }] },
          ]
        },
      },
    })
    const result = await mcp.get('codex')
    expect(observedCwd.startsWith(dir + '/')).toBe(true)
    expect(entriesInsideCwd).toEqual([])
    expect(readdirSync(dir + '/mcp-cwd')).toEqual([])
    expect(result.error).toBeUndefined()
    expect(result.servers.map(({ name, source }) => [name, source])).toEqual([
      ['hwcx', 'builtin'],
      ['hwcx', 'user'],
      ['plug', 'plugin'],
      ['App', 'connector'],
    ])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('createMcp caches per provider, joins in-flight promises, respects manual refresh, and does not cache failures', async () => {
  const dir = mkdtempSync(tmpdir() + '/hwcx-mcp-cache-test-')
  try {
    let time = 0
    let codexCalls = 0
    let claudeCalls = 0
    const firstCodex = Promise.withResolvers<McpServer[]>()
    let failCodex = false
    const mcp = createMcp(dir, {
      now: () => time,
      ttlMs: 60_000,
      readers: {
        codex: () => {
          codexCalls++
          if (failCodex) return Promise.reject(new Error('stderr with MASKED_SECRET_TOKEN'))
          if (codexCalls === 1) return firstCodex.promise
          return Promise.resolve([{ name: `run-${codexCalls}`, source: 'user', status: 'enabled' }])
        },
        claude: async () => {
          claudeCalls++
          throw Object.assign(new Error('not found'), { code: 'ENOENT' })
        },
      },
    })

    const first = mcp.get('codex', false)
    const joined = mcp.get('codex', true)
    firstCodex.resolve([{ name: 'run-1', source: 'user', status: 'enabled' }])
    const [r1, r2] = await Promise.all([first, joined])
    expect(codexCalls).toBe(1)
    expect(r1).toEqual(r2)

    time = 59_000
    const cached = await mcp.get('codex', false)
    expect(codexCalls).toBe(1)
    expect(cached.servers[1]?.name).toBe('run-1')

    const refreshed = await mcp.get('codex', true)
    expect(codexCalls).toBe(2)
    expect(refreshed.servers[1]?.name).toBe('run-2')

    time = 120_000
    failCodex = true
    const failed = await mcp.get('codex', false)
    expect(codexCalls).toBe(3)
    expect(failed.error).toBe('failed')
    expect(failed.servers.map((server) => server.name)).toEqual(['hwcx'])
    expect(JSON.stringify(failed)).not.toContain('MASKED_SECRET_TOKEN')

    failCodex = false
    const retried = await mcp.get('codex', false)
    expect(codexCalls).toBe(4)
    expect(retried.error).toBeUndefined()
    expect(retried.servers[1]?.name).toBe('run-4')

    const missing1 = await mcp.get('claude', false)
    const missing2 = await mcp.get('claude', false)
    expect(claudeCalls).toBe(2)
    expect(missing1.error).toBe('not-installed')
    expect(missing1.servers.map((server) => server.name)).toEqual(['hwcx'])
    expect(missing2.error).toBe('not-installed')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('createMcp serializes toggles, invalidates cache, and prevents stale reads from caching', async () => {
  const dir = mkdtempSync(tmpdir() + '/hwcx-mcp-toggle-test-')
  try {
    const events: string[] = []
    let readCount = 0
    const firstRead = Promise.withResolvers<{ servers: McpServer[]; connectorsEnabled: boolean }>()
    const firstWrite = Promise.withResolvers<void>()
    let writeCount = 0
    const mcp = createMcp(dir, {
      readers: {
        codex: async () => {
          readCount++
          if (readCount === 1) return firstRead.promise
          return {
            servers: [
              {
                name: 'Alpha',
                source: 'connector',
                status: 'disabled',
                toggleId: 'c1',
                enabled: false,
              },
            ],
            connectorsEnabled: false,
          }
        },
      },
      writers: {
        codex: async (_cwd, request) => {
          const seq = ++writeCount
          events.push(`start:${seq}:${request.target}`)
          if (seq === 1) await firstWrite.promise
          if (seq === 3) throw Object.assign(new Error('missing'), { code: 'ENOENT' })
          if (seq === 4) throw new Error('boom MASKED_WRITE_SECRET')
          events.push(`end:${seq}`)
        },
      },
    })

    const staleRead = mcp.get('codex')
    const write1 = mcp.toggle('codex', {
      target: 'server',
      source: 'connector',
      id: 'c1',
      enabled: false,
    })
    const write2 = mcp.toggle('codex', { target: 'connectors', enabled: false })
    firstRead.resolve({
      servers: [
        { name: 'Alpha', source: 'connector', status: 'connected', toggleId: 'c1', enabled: true },
      ],
      connectorsEnabled: true,
    })
    await staleRead
    firstWrite.resolve()
    expect(await write1).toEqual({ ok: true })
    expect(await write2).toEqual({ ok: true })
    expect(events).toEqual(['start:1:server', 'end:1', 'start:2:connectors', 'end:2'])

    const fresh = await mcp.get('codex')
    expect(readCount).toBe(2)
    expect(fresh.connectorsEnabled).toBe(false)
    expect(fresh.servers[1]?.status).toBe('disabled')

    expect(await mcp.toggle('codex', { target: 'connectors', enabled: true })).toEqual({
      ok: false,
      error: 'not-installed',
    })
    const failed = await mcp.toggle('codex', { target: 'connectors', enabled: true })
    expect(failed).toEqual({ ok: false, error: 'failed' })
    expect(JSON.stringify(failed)).not.toContain('MASKED_')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('MCP routes require login, validate payloads, and forward get and toggle requests', async () => {
  const dir = mkdtempSync(tmpdir() + '/hwcx-mcp-route-test-')
  try {
    const calls: [string, boolean][] = []
    const toggles: [string, unknown][] = []
    let toggleOutcome: { ok: true } | { ok: false; error: 'not-installed' | 'failed' } = {
      ok: true,
    }
    const app = createApi(dir, {
      mcp: {
        get: async (provider, refresh = false) => {
          calls.push([provider, refresh])
          return { provider, servers: [builtinMcpServer()] }
        },
        toggle: async (provider, request) => {
          toggles.push([provider, request])
          return toggleOutcome
        },
      },
    })
    expect((await app.request('/mcp/codex')).status).toBe(401)
    expect(
      (
        await app.request('/mcp/codex', {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ target: 'connectors', enabled: false }),
        })
      ).status,
    ).toBe(401)

    const cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
    expect((await app.request('/mcp/unknown', { headers: { cookie } })).status).toBe(400)
    const ok = await app.request('/mcp/claude?refresh=1', { headers: { cookie } })
    expect(ok.status).toBe(200)
    expect(await ok.json()).toEqual({ provider: 'claude', servers: [builtinMcpServer()] })
    expect(calls).toEqual([['claude', true]])

    const put = (provider: string, body: unknown) =>
      app.request(`/mcp/${provider}`, {
        method: 'PUT',
        headers: { cookie, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })

    expect((await put('agy', { target: 'connectors', enabled: false })).status).toBe(400)
    expect((await put('claude', { target: 'connectors', enabled: false })).status).toBe(200)
    expect(
      (
        await put('codex', {
          target: 'server',
          source: 'connector',
          id: '_default',
          enabled: false,
        })
      ).status,
    ).toBe(400)
    expect(
      (await put('codex', { target: 'server', source: 'user', id: 'bad\nid', enabled: false }))
        .status,
    ).toBe(400)
    expect((await put('codex', { target: 'unknown', enabled: false })).status).toBe(400)

    const toggleAll = await put('codex', { target: 'connectors', enabled: false })
    expect(toggleAll.status).toBe(200)
    expect(await toggleAll.json()).toEqual({ ok: true })

    const toggleOne = await put('codex', {
      target: 'server',
      source: 'connector',
      id: 'conn_alpha',
      enabled: false,
    })
    expect(toggleOne.status).toBe(200)

    toggleOutcome = { ok: false, error: 'not-installed' }
    expect((await put('codex', { target: 'connectors', enabled: true })).status).toBe(503)

    toggleOutcome = { ok: false, error: 'failed' }
    expect((await put('codex', { target: 'connectors', enabled: true })).status).toBe(500)

    expect(toggles).toEqual([
      ['claude', { target: 'connectors', enabled: false }],
      ['codex', { target: 'connectors', enabled: false }],
      ['codex', { target: 'server', source: 'connector', id: 'conn_alpha', enabled: false }],
      ['codex', { target: 'connectors', enabled: true }],
      ['codex', { target: 'connectors', enabled: true }],
    ])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
