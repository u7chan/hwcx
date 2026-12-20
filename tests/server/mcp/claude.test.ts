import { expect, test } from 'bun:test'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  parseClaudeMcp,
  pollClaudeMcp,
  readClaudeMcpSettings,
  writeClaudeMcpToggle,
  type RawClaudeMcpStatus,
} from '../../../src/server/mcp/claude'

const maskedClaudeStatus = {
  mcpServers: [
    {
      name: 'claude.ai Calendar',
      status: 'connected',
      serverInfo: { name: 'calendar-proxy', version: '1.0.0' },
      config: {
        type: 'claudeai-proxy',
        url: 'https://claude.ai/proxy?token=MASKED_PROXY_TOKEN',
        id: 'MASKED_PROXY_ID',
      },
      transport: 'claudeai-proxy',
      sessionProxied: true,
      scope: 'claudeai',
      source: 'claudeai',
      tools: [
        { name: 'list_events', annotations: { readOnly: true } },
        { name: 'create_event', annotations: {} },
      ],
    },
    {
      name: 'claude.ai Drive',
      status: 'needs-auth',
      config: {
        type: 'claudeai-proxy',
        url: 'https://claude.ai/proxy?token=MASKED_DRIVE_TOKEN',
        id: 'MASKED_DRIVE_ID',
      },
      transport: 'claudeai-proxy',
      neverConnected: true,
      scope: 'claudeai',
      source: 'claudeai',
    },
    {
      name: 'plugin:sample-plug:plug_echo',
      status: 'connected',
      config: {
        type: 'stdio',
        command: 'node',
        args: ['--key', 'MASKED_PLUGIN_ARG'],
        env: { SECRET: 'MASKED_PLUGIN_ENV' },
      },
      transport: 'stdio',
      scope: 'dynamic',
      source: 'plugin',
      tools: [],
    },
    {
      name: 'my_http',
      status: 'failed',
      error: 'SdkHttpError dialing https://example.invalid?key=MASKED_ERROR_SECRET',
      config: {
        type: 'http',
        url: 'https://example.invalid/mcp?key=MASKED_URL_SECRET',
        headers: { Authorization: 'Bearer MASKED_HEADER_SECRET' },
      },
      transport: 'http',
      urlHost: 'example.invalid',
      scope: 'user',
      source: 'user',
    },
    {
      name: 'my_disabled',
      status: 'disabled',
      scope: 'user',
      source: 'user',
    },
  ],
} as RawClaudeMcpStatus

test('Claude maps connectors, plugins, local servers, and tool names while stripping sensitive fields', () => {
  const servers = parseClaudeMcp(maskedClaudeStatus)
  expect(servers).toEqual([
    {
      name: 'claude.ai Calendar',
      source: 'connector',
      status: 'connected',
      toggleId: 'claude.ai Calendar',
      enabled: true,
      tools: [{ name: 'list_events' }, { name: 'create_event' }],
    },
    {
      name: 'claude.ai Drive',
      source: 'connector',
      status: 'needs-auth',
      toggleId: 'claude.ai Drive',
      enabled: true,
    },
    {
      name: 'plugin:sample-plug:plug_echo',
      source: 'plugin',
      status: 'connected',
      tools: [],
    },
    {
      name: 'my_http',
      source: 'user',
      status: 'failed',
      toggleId: 'my_http',
      enabled: true,
    },
    {
      name: 'my_disabled',
      source: 'user',
      status: 'disabled',
    },
  ])
  const serialized = JSON.stringify(servers)
  expect(serialized).not.toContain('MASKED_')
  expect(serialized).not.toContain('annotations')
  expect(serialized).not.toContain('transport')
  expect(serialized).not.toContain('SdkHttpError')
})

test('Claude polling waits until connectorsPending and pending items settle', async () => {
  const responses: RawClaudeMcpStatus[] = [
    { connectorsPending: true, mcpServers: [] },
    {
      mcpServers: [
        { name: 'claude.ai Calendar', status: 'pending', source: 'claudeai' },
        { name: 'claude.ai Drive', status: 'needs-auth', source: 'claudeai' },
      ],
    },
    {
      mcpServers: [
        {
          name: 'claude.ai Calendar',
          status: 'connected',
          source: 'claudeai',
          tools: [{ name: 'list_events' }],
        },
        { name: 'claude.ai Drive', status: 'needs-auth', source: 'claudeai' },
      ],
    },
  ]
  let time = 0
  let index = 0
  const result = await pollClaudeMcp(async () => responses[index++]!, {
    timeoutMs: 9000,
    pollIntervalMs: 300,
    now: () => time,
    sleep: async (ms) => {
      time += ms
    },
  })
  expect(index).toBe(3)
  expect(parseClaudeMcp(result)).toEqual([
    {
      name: 'claude.ai Calendar',
      source: 'connector',
      status: 'connected',
      toggleId: 'claude.ai Calendar',
      enabled: true,
      tools: [{ name: 'list_events' }],
    },
    {
      name: 'claude.ai Drive',
      source: 'connector',
      status: 'needs-auth',
      toggleId: 'claude.ai Drive',
      enabled: true,
    },
  ])
})

test('Claude polling stops at the timeout limit and keeps unfinished items as pending', async () => {
  let time = 0
  let polls = 0
  const result = await pollClaudeMcp(
    async () => {
      polls++
      return {
        mcpServers: [{ name: 'slow_server', status: 'pending', source: 'user' }],
      }
    },
    {
      timeoutMs: 900,
      pollIntervalMs: 300,
      now: () => time,
      sleep: async (ms) => {
        time += ms
      },
    },
  )
  expect(polls).toBe(4)
  expect(time).toBe(900)
  expect(parseClaudeMcp(result)).toEqual([
    {
      name: 'slow_server',
      source: 'user',
      status: 'pending',
      toggleId: 'slow_server',
      enabled: true,
    },
  ])
})

test('Claude merges deniedMcpServers without exposing non-serverName rules or plugin entries', () => {
  const servers = parseClaudeMcp(
    {
      mcpServers: [
        {
          name: 'claude.ai Docs',
          source: 'claudeai',
          status: 'connected',
          tools: [{ name: 'get' }],
        },
        {
          name: 'claude.ai Slack',
          source: 'claudeai',
          status: 'connected',
          tools: [{ name: 'post' }],
        },
        { name: 'plugin:plug:tool', source: 'plugin', status: 'connected' },
      ],
    },
    {
      connectorsEnabled: true,
      deniedServerNames: ['claude.ai Slack', 'claude.ai Drive', 'my_local', 'plugin:plug:ignored'],
    },
  )
  expect(servers).toEqual([
    {
      name: 'claude.ai Docs',
      source: 'connector',
      status: 'connected',
      toggleId: 'claude.ai Docs',
      enabled: true,
      tools: [{ name: 'get' }],
    },
    {
      name: 'claude.ai Slack',
      source: 'connector',
      status: 'disabled',
      toggleId: 'claude.ai Slack',
      enabled: false,
    },
    {
      name: 'plugin:plug:tool',
      source: 'plugin',
      status: 'connected',
    },
    {
      name: 'claude.ai Drive',
      source: 'connector',
      status: 'disabled',
      toggleId: 'claude.ai Drive',
      enabled: false,
    },
    {
      name: 'my_local',
      source: 'user',
      status: 'disabled',
      toggleId: 'my_local',
      enabled: false,
    },
  ])

  const hiddenConnectors = parseClaudeMcp(
    { mcpServers: [{ name: 'my_user', source: 'user', status: 'connected' }] },
    { connectorsEnabled: false, deniedServerNames: ['claude.ai Slack', 'my_denied'] },
  )
  expect(hiddenConnectors).toEqual([
    { name: 'my_user', source: 'user', status: 'connected', toggleId: 'my_user', enabled: true },
    {
      name: 'my_denied',
      source: 'user',
      status: 'disabled',
      toggleId: 'my_denied',
      enabled: false,
    },
  ])
})

test('Claude reads and writes settings.json toggles while preserving unrelated settings and rules', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'hwcx-claude-mcp-settings-'))
  const settingsPath = join(dir, 'settings.json')
  try {
    expect(await readClaudeMcpSettings(settingsPath)).toEqual({
      connectorsEnabled: true,
      deniedServerNames: [],
    })

    await writeFile(
      settingsPath,
      JSON.stringify(
        {
          syncClaudeAiPlugins: true,
          deniedMcpServers: [
            { serverUrl: 'https://secret.example/mcp?token=MASKED_TOKEN' },
            { serverName: 'keep_with_extra', serverUrl: 'https://other.example/mcp' },
          ],
        },
        null,
        2,
      ),
    )

    await writeClaudeMcpToggle(
      { target: 'server', source: 'connector', id: 'claude.ai Slack', enabled: false },
      settingsPath,
    )
    await writeClaudeMcpToggle(
      { target: 'server', source: 'connector', id: 'claude.ai Slack', enabled: false },
      settingsPath,
    )
    await writeClaudeMcpToggle({ target: 'connectors', enabled: false }, settingsPath)

    expect(await readClaudeMcpSettings(settingsPath)).toEqual({
      connectorsEnabled: false,
      deniedServerNames: ['claude.ai Slack'],
    })

    await writeClaudeMcpToggle({ target: 'connectors', enabled: true }, settingsPath)
    await writeClaudeMcpToggle(
      { target: 'server', source: 'connector', id: 'claude.ai Slack', enabled: true },
      settingsPath,
    )

    const saved = JSON.parse(await readFile(settingsPath, 'utf8'))
    expect(saved).toEqual({
      syncClaudeAiPlugins: true,
      deniedMcpServers: [
        { serverUrl: 'https://secret.example/mcp?token=MASKED_TOKEN' },
        { serverName: 'keep_with_extra', serverUrl: 'https://other.example/mcp' },
      ],
    })

    await writeFile(settingsPath, JSON.stringify({}))
    await writeClaudeMcpToggle(
      { target: 'server', source: 'user', id: 'my_local', enabled: false },
      settingsPath,
    )
    await writeClaudeMcpToggle(
      { target: 'server', source: 'user', id: 'my_local', enabled: true },
      settingsPath,
    )
    expect(JSON.parse(await readFile(settingsPath, 'utf8'))).toEqual({})

    await expect(
      writeClaudeMcpToggle(
        { target: 'server', source: 'user', id: 'plugin:plug:srv', enabled: false },
        settingsPath,
      ),
    ).rejects.toThrow()
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
