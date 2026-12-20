import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import type { McpServer } from '../../shared/mcp'

const defaultConfigPath = homedir() + '/.gemini/config/mcp_config.json'
const pluginTimeoutMs = 10000

type RunPluginList = (cwd: string) => Promise<string>

function runAgyPluginList(cwd: string) {
  return new Promise<string>((resolve, reject) => {
    const child = execFile(
      'agy',
      ['plugin', 'list', '--json'],
      {
        cwd,
        env: { ...process.env, AGY_CLI_DISABLE_AUTO_UPDATE: '1' },
        timeout: pluginTimeoutMs,
        maxBuffer: 8 * 1024 * 1024,
        killSignal: 'SIGKILL',
      },
      (error, stdout) => {
        if (error) return reject(error)
        resolve(stdout)
      },
    )
    child.stdin?.end()
  })
}

export function parseAgyMcpConfig(content: string): McpServer[] {
  if (!content.trim()) return []
  const parsed = JSON.parse(content) as {
    mcpServers?: Record<string, { disabled?: unknown } | null | undefined> | null
  }
  const rawServers = parsed?.mcpServers
  if (!rawServers || typeof rawServers !== 'object' || Array.isArray(rawServers)) return []
  const servers: McpServer[] = []
  for (const [name, entry] of Object.entries(rawServers)) {
    if (!name.trim()) continue
    servers.push({
      name,
      source: 'user',
      status: entry?.disabled === true ? 'disabled' : 'enabled',
    })
  }
  return servers
}

export function parseAgyPlugins(output: string): McpServer[] {
  if (!output.trim()) return []
  const plugins = JSON.parse(output) as unknown
  if (!Array.isArray(plugins)) return []
  const servers: McpServer[] = []
  for (const plugin of plugins) {
    if (!plugin || typeof plugin !== 'object') continue
    const raw = plugin as { enabled?: unknown; mcpServers?: unknown }
    if (!Array.isArray(raw.mcpServers)) continue
    const status = raw.enabled === false ? 'disabled' : 'enabled'
    for (const serverName of raw.mcpServers) {
      if (typeof serverName !== 'string' || !serverName.trim()) continue
      servers.push({
        name: serverName,
        source: 'plugin',
        status,
      })
    }
  }
  return servers
}

async function readOptionalFile(path: string) {
  try {
    return await readFile(path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return ''
    throw error
  }
}

export async function readAgyMcp(
  cwd: string,
  options: { configPath?: string; runPluginList?: RunPluginList } = {},
): Promise<McpServer[]> {
  const configPath = options.configPath ?? defaultConfigPath
  const runPluginList = options.runPluginList ?? runAgyPluginList
  const [pluginOutput, configContent] = await Promise.all([
    runPluginList(cwd),
    readOptionalFile(configPath),
  ])
  return [...parseAgyMcpConfig(configContent), ...parseAgyPlugins(pluginOutput)]
}
