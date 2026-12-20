import { expect, test } from 'bun:test'
import {
  codexToggleKeyPath,
  parseCodexMcp,
  readCodexMcp,
  writeCodexMcpToggle,
  type RawCodexAppsConfig,
  type RawCodexConfiguredServers,
  type RawCodexServerStatus,
} from '../../../src/server/mcp/codex'

const maskedConfiguredServers: RawCodexConfiguredServers = {
  working_local: {
    enabled: true,
  },
  disabled_local: {
    enabled: false,
  },
  failed_http: {
    enabled: true,
  },
  config_only_enabled: {
    enabled: true,
  },
  config_only_disabled: {
    enabled: false,
  },
  hwcx: {
    enabled: true,
  },
}

const maskedStatusEntries: RawCodexServerStatus[] = [
  {
    name: 'working_local',
    pluginId: null,
    serverInfo: { name: 'mock-mcp', title: null, version: '1.0.0' },
    tools: {
      ping: {
        name: 'ping',
        description: 'Ping pong',
        _meta: { internal: 'MASKED_TOOL_META' },
      },
    },
    toolListMeta: null,
    toolsError: null,
    authStatus: 'unsupported',
  },
  {
    name: 'disabled_local',
    pluginId: null,
    serverInfo: null,
    tools: {},
    toolListMeta: null,
    toolsError: null,
    authStatus: 'unsupported',
  },
  {
    name: 'failed_http',
    pluginId: null,
    serverInfo: null,
    tools: {},
    toolListMeta: null,
    toolsError: 'MCP startup failed: https://example.invalid/mcp?token=MASKED_ERR_SECRET',
    authStatus: 'bearerToken',
  },
  {
    name: 'oauth_pending',
    pluginId: null,
    serverInfo: null,
    tools: {},
    toolListMeta: null,
    toolsError: null,
    authStatus: 'notLoggedIn',
  },
  {
    name: 'plugin_mcp',
    pluginId: 'sample-plugin',
    serverInfo: { name: 'plugin-mcp', version: '1.0.0' },
    tools: {},
    toolListMeta: null,
    toolsError: null,
    authStatus: 'unsupported',
  },
  {
    name: 'hwcx',
    pluginId: null,
    serverInfo: { name: 'custom-hwcx', version: '1.0.0' },
    tools: { custom_tool: { name: 'custom_tool', description: 'User defined' } },
    toolListMeta: null,
    toolsError: null,
    authStatus: 'unsupported',
  },
  {
    name: 'codex_apps',
    pluginId: null,
    serverInfo: { name: 'codex-apps', version: '1.0.0' },
    toolListMeta: {
      'openai/apps': [
        {
          connectorId: 'conn_alpha',
          serverCapabilities: {},
          connectorName: 'Alpha App',
          connectorDescription: 'MASKED_CONNECTOR_DESC',
        },
        {
          connectorId: 'conn_internal_empty',
          serverCapabilities: {},
        },
        {
          connectorId: 'conn_beta',
          serverCapabilities: {},
          connectorName: 'Beta App',
        },
      ],
    },
    tools: {
      alpha_list: {
        name: 'alpha_list',
        description: 'List alpha items',
        _meta: {
          connector_id: 'conn_alpha',
          connector_name: 'Alpha App',
          link_id: 'MASKED_LINK_ID',
        },
      },
      beta_get: {
        name: 'beta_get',
        description: 'Get beta item',
        _meta: {
          connectorId: 'conn_beta',
          link_id: 'MASKED_LINK_ID_2',
        },
      },
    },
    toolsError: null,
    authStatus: 'bearerToken',
  },
]

test('Codex splits codex_apps connectors, drops unnamed empty entries, and merges local settings', () => {
  const servers = parseCodexMcp(maskedConfiguredServers, maskedStatusEntries)
  expect(servers).toEqual([
    {
      name: 'working_local',
      source: 'user',
      status: 'connected',
      toggleId: 'working_local',
      enabled: true,
      tools: [{ name: 'ping', description: 'Ping pong' }],
    },
    {
      name: 'disabled_local',
      source: 'user',
      status: 'disabled',
      toggleId: 'disabled_local',
      enabled: false,
    },
    {
      name: 'failed_http',
      source: 'user',
      status: 'failed',
      toggleId: 'failed_http',
      enabled: true,
    },
    { name: 'oauth_pending', source: 'user', status: 'needs-auth' },
    { name: 'plugin_mcp', source: 'plugin', status: 'connected', tools: [] },
    {
      name: 'hwcx',
      source: 'user',
      status: 'connected',
      toggleId: 'hwcx',
      enabled: true,
      tools: [{ name: 'custom_tool', description: 'User defined' }],
    },
    {
      name: 'Alpha App',
      source: 'connector',
      status: 'connected',
      toggleId: 'conn_alpha',
      enabled: true,
      tools: [{ name: 'alpha_list', description: 'List alpha items' }],
    },
    {
      name: 'Beta App',
      source: 'connector',
      status: 'connected',
      toggleId: 'conn_beta',
      enabled: true,
      tools: [{ name: 'beta_get', description: 'Get beta item' }],
    },
    {
      name: 'config_only_enabled',
      source: 'user',
      status: 'enabled',
      toggleId: 'config_only_enabled',
      enabled: true,
    },
    {
      name: 'config_only_disabled',
      source: 'user',
      status: 'disabled',
      toggleId: 'config_only_disabled',
      enabled: false,
    },
  ])
})

test('Codex applies apps._default and per-connector enabled flags to codex_apps entries', () => {
  const appsConfig: RawCodexAppsConfig = {
    _default: { enabled: false },
    conn_beta: { enabled: true },
  }
  const codexAppsOnly = maskedStatusEntries.filter((entry) => entry.name === 'codex_apps')
  const servers = parseCodexMcp({}, codexAppsOnly, appsConfig)
  expect(servers).toEqual([
    {
      name: 'Alpha App',
      source: 'connector',
      status: 'disabled',
      toggleId: 'conn_alpha',
      enabled: false,
    },
    {
      name: 'Beta App',
      source: 'connector',
      status: 'connected',
      toggleId: 'conn_beta',
      enabled: true,
      tools: [{ name: 'beta_get', description: 'Get beta item' }],
    },
  ])
})

test('Codex strips sensitive fields via allowlist and succeeds without codex_apps', () => {
  const statusWithSecrets = [
    {
      name: 'remote_http',
      httpUrl: 'https://example.invalid/mcp?token=MASKED_URL_TOKEN',
      httpOrigin: 'https://example.invalid',
      serverInfo: { name: 'remote' },
      tools: {
        run: {
          name: 'run',
          description: 'Run action',
          inputSchema: { secretDefault: 'MASKED_SCHEMA_SECRET' },
          _meta: { token: 'MASKED_META_SECRET' },
        },
      },
      toolsError: null,
      authStatus: 'bearerToken',
    } as RawCodexServerStatus,
  ]
  const configWithSecrets = {
    remote_http: {
      enabled: true,
      url: 'https://example.invalid/mcp?token=MASKED_CONFIG_TOKEN',
      http_headers: { Authorization: 'Bearer MASKED_HEADER_SECRET' },
      env: { API_KEY: 'MASKED_ENV_SECRET' },
      args: ['--secret', 'MASKED_ARG_SECRET'],
    },
  }
  const servers = parseCodexMcp(configWithSecrets, statusWithSecrets)
  const serialized = JSON.stringify(servers)
  expect(servers).toEqual([
    {
      name: 'remote_http',
      source: 'user',
      status: 'connected',
      toggleId: 'remote_http',
      enabled: true,
      tools: [{ name: 'run', description: 'Run action' }],
    },
  ])
  expect(serialized).not.toContain('MASKED_')
  expect(serialized).not.toContain('httpUrl')
  expect(serialized).not.toContain('inputSchema')
})

test('Codex follows nextCursor across pages, reports features.apps, and passes the empty cwd', async () => {
  const calls: { method: string; params: object }[] = []
  let receivedCwd: string | undefined
  const result = await readCodexMcp('/tmp/empty-codex-cwd', async (read, options) => {
    receivedCwd = options?.cwd
    return read(async <T>(method: string, params: object) => {
      calls.push({ method, params })
      if (method === 'config/read') {
        return {
          config: {
            mcp_servers: { first: { enabled: true } },
            apps: { c1: { enabled: false } },
            features: { apps: false },
          },
        } as T
      }
      if (method === 'mcpServerStatus/list') {
        const cursor = (params as { cursor?: string }).cursor
        if (!cursor) {
          return {
            data: [{ name: 'first', serverInfo: { name: 'first' }, tools: {}, toolsError: null }],
            nextCursor: 'page-2',
          } as T
        }
        return {
          data: [
            {
              name: 'codex_apps',
              serverInfo: { name: 'codex-apps' },
              toolListMeta: {
                'openai/apps': [{ connectorId: 'c1', connectorName: 'Connector One' }],
              },
              tools: {
                t1: { name: 't1', description: 'Tool 1', _meta: { connector_id: 'c1' } },
              },
              toolsError: null,
              authStatus: 'bearerToken',
            },
          ],
          nextCursor: null,
        } as T
      }
      throw new Error('Unexpected method')
    })
  })
  expect(receivedCwd).toBe('/tmp/empty-codex-cwd')
  expect(calls).toEqual([
    { method: 'config/read', params: {} },
    { method: 'mcpServerStatus/list', params: { detail: 'toolsAndAuthOnly' } },
    { method: 'mcpServerStatus/list', params: { detail: 'toolsAndAuthOnly', cursor: 'page-2' } },
  ])
  expect(result).toEqual({
    connectorsEnabled: false,
    servers: [
      {
        name: 'first',
        source: 'user',
        status: 'connected',
        toggleId: 'first',
        enabled: true,
        tools: [],
      },
      {
        name: 'Connector One',
        source: 'connector',
        status: 'disabled',
        toggleId: 'c1',
        enabled: false,
      },
    ],
  })
})

test('Codex builds escaped TOML key paths and writes toggles via config/value/write', async () => {
  expect(codexToggleKeyPath({ target: 'connectors', enabled: false })).toBe('features.apps')
  expect(
    codexToggleKeyPath({
      target: 'server',
      source: 'connector',
      id: 'connector_openai_chatgpt_pets',
      enabled: false,
    }),
  ).toBe('apps.connector_openai_chatgpt_pets.enabled')
  expect(
    codexToggleKeyPath({
      target: 'server',
      source: 'user',
      id: 'my-local_server',
      enabled: true,
    }),
  ).toBe('mcp_servers.my-local_server.enabled')
  expect(
    codexToggleKeyPath({
      target: 'server',
      source: 'user',
      id: 'my.dotted "name"',
      enabled: false,
    }),
  ).toBe('mcp_servers."my.dotted \\"name\\"".enabled')

  const writes: { method: string; params: object }[] = []
  let receivedCwd: string | undefined
  await writeCodexMcpToggle(
    '/tmp/empty-write-cwd',
    { target: 'server', source: 'connector', id: 'conn_alpha', enabled: false },
    async (read, options) => {
      receivedCwd = options?.cwd
      return read(async <T>(method: string, params: object) => {
        writes.push({ method, params })
        return { status: 'ok' } as T
      })
    },
  )
  expect(receivedCwd).toBe('/tmp/empty-write-cwd')
  expect(writes).toEqual([
    {
      method: 'config/value/write',
      params: {
        keyPath: 'apps.conn_alpha.enabled',
        value: false,
        mergeStrategy: 'upsert',
      },
    },
  ])
})
