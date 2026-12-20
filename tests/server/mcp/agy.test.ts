import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { parseAgyMcpConfig, parseAgyPlugins, readAgyMcp } from '../../../src/server/mcp/agy'

const maskedConfigJson = JSON.stringify({
  mcpServers: {
    enabled_remote: {
      serverUrl: 'https://example.invalid/mcp?token=MASKED_URL_SECRET',
      headers: { Authorization: 'Bearer MASKED_HEADER_SECRET' },
    },
    disabled_stdio: {
      command: 'node',
      args: ['server.js', '--token', 'MASKED_ARG_SECRET'],
      env: { API_KEY: 'MASKED_ENV_SECRET' },
      disabled: true,
    },
  },
})

const maskedPluginsJson = JSON.stringify([
  {
    name: 'enabled-plugin',
    enabled: true,
    version: '1.0.0',
    source: 'antigravity',
    path: '/home/user/.gemini/config/plugins/MASKED_PLUGIN_PATH',
    mcpServers: ['plugin_a', 'plugin_b'],
  },
  {
    name: 'disabled-plugin',
    enabled: false,
    version: '1.0.0',
    source: 'antigravity',
    path: '/home/user/.gemini/config/plugins/MASKED_DISABLED_PATH',
    mcpServers: ['plugin_off'],
  },
  {
    name: 'no-mcp-plugin',
    enabled: true,
    version: '1.0.0',
    source: 'antigravity',
    path: '/home/user/.gemini/config/plugins/MASKED_EMPTY_PATH',
  },
])

test('Antigravity parses mcp_config.json and strips sensitive fields without setting tools', () => {
  const servers = parseAgyMcpConfig(maskedConfigJson)
  expect(servers).toEqual([
    { name: 'enabled_remote', source: 'user', status: 'enabled' },
    { name: 'disabled_stdio', source: 'user', status: 'disabled' },
  ])
  expect(servers.every((server) => server.tools === undefined)).toBe(true)
  expect(JSON.stringify(servers)).not.toContain('MASKED_')
  expect(parseAgyMcpConfig('')).toEqual([])
  expect(parseAgyMcpConfig('   \n')).toEqual([])
})

test('Antigravity parses plugin list JSON and strips plugin metadata', () => {
  const servers = parseAgyPlugins(maskedPluginsJson)
  expect(servers).toEqual([
    { name: 'plugin_a', source: 'plugin', status: 'enabled' },
    { name: 'plugin_b', source: 'plugin', status: 'enabled' },
    { name: 'plugin_off', source: 'plugin', status: 'disabled' },
  ])
  expect(servers.every((server) => server.tools === undefined)).toBe(true)
  expect(JSON.stringify(servers)).not.toContain('MASKED_')
})

test('Antigravity combines config file and plugin list and tolerates a missing config file', async () => {
  const dir = mkdtempSync(tmpdir() + '/hwcx-agy-mcp-test-')
  try {
    const configPath = dir + '/mcp_config.json'
    let receivedCwd = ''
    const withoutConfig = await readAgyMcp('/tmp/empty-agy-cwd', {
      configPath,
      runPluginList: async (cwd) => {
        receivedCwd = cwd
        return maskedPluginsJson
      },
    })
    expect(receivedCwd).toBe('/tmp/empty-agy-cwd')
    expect(withoutConfig).toEqual([
      { name: 'plugin_a', source: 'plugin', status: 'enabled' },
      { name: 'plugin_b', source: 'plugin', status: 'enabled' },
      { name: 'plugin_off', source: 'plugin', status: 'disabled' },
    ])

    writeFileSync(configPath, maskedConfigJson)
    const combined = await readAgyMcp('/tmp/empty-agy-cwd', {
      configPath,
      runPluginList: async () => maskedPluginsJson,
    })
    expect(combined.map((server) => [server.name, server.source, server.status])).toEqual([
      ['enabled_remote', 'user', 'enabled'],
      ['disabled_stdio', 'user', 'disabled'],
      ['plugin_a', 'plugin', 'enabled'],
      ['plugin_b', 'plugin', 'enabled'],
      ['plugin_off', 'plugin', 'disabled'],
    ])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
