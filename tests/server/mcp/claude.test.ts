import { expect, test } from 'bun:test'
import {
  parseClaudeMcp,
  pollClaudeMcp,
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
      tools: [{ name: 'list_events' }, { name: 'create_event' }],
    },
    {
      name: 'claude.ai Drive',
      source: 'connector',
      status: 'needs-auth',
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
      tools: [{ name: 'list_events' }],
    },
    {
      name: 'claude.ai Drive',
      source: 'connector',
      status: 'needs-auth',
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
    { name: 'slow_server', source: 'user', status: 'pending' },
  ])
})
