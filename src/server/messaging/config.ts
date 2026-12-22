import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { isIP } from 'node:net'
import { authDir } from '../auth/credentials'
import { savedAgents, type Target } from '../projects/agents'
import { readSettings, writeSettings } from '../settings'
import { readSystemPrompt, taggedSystemPrompt } from '../system-prompt/system-prompt'

export function previewUrlTemplates(env: Record<string, string | undefined> = process.env) {
  return (env.HWCX_PREVIEW_URLS ?? '')
    .split(',')
    .map((url) => url.trim())
    .filter(Boolean)
}

function previewAllowedHosts(urls: string[]) {
  const hosts = urls.flatMap((url) => {
    const hostname = URL.parse(url.replaceAll(':{port}', ''))?.hostname
    if (!hostname || isIP(hostname) || hostname.startsWith('[')) return []
    if (!hostname.includes('{port}')) return [hostname]
    return [hostname.slice(hostname.indexOf('.', hostname.indexOf('{port}')))]
  })
  return [...new Set(hosts)]
}

function devServerPreviewInstructions(env: Record<string, string | undefined>) {
  const ports = env.HWCX_PREVIEW_PORTS?.trim()
  if (!ports) return undefined
  const urls = previewUrlTemplates(env)
  const bind = `When starting a dev server for external preview, bind to 0.0.0.0 on an available port in ${ports} (if in use, try the next port in that range; never use ports outside it).`
  if (!urls.length) return bind
  const hosts = previewAllowedHosts(urls)
  const allowHosts = hosts.length
    ? ` Allow ${hosts.join(', ')} in the dev server's allowedHosts (for Vite: server.allowedHosts: [${hosts.map((host) => `'${host}'`).join(', ')}]).`
    : ''
  const target = urls.length === 1 ? 'the preview URL' : 'all preview URLs'
  return `${bind}${allowHosts} Share ${target} using ${urls.join(', ')} (replace {port} with the chosen port).`
}

const respondInstructions =
  'When you receive a message headed [hwcx agent SENDER request REQUEST_ID], finish the task, then send the result with the hwcx respond tool using that REQUEST_ID. A normal chat reply does not reach the sender.'

export function agentInstructions(env: Record<string, string | undefined> = process.env) {
  return [respondInstructions, devServerPreviewInstructions(env)].filter(Boolean).join('\n\n')
}

const agyLazyToolInstructions =
  'The hwcx tools are lazy MCP tools, so they are available even when they are missing from your tool declarations. Call respond through call_mcp_tool with ServerName "hwcx_hwcx", ToolName "respond" and Arguments {"requestId": REQUEST_ID, "text": RESULT}.'

export function messagingDir(dir: string, id: string, cli: Target['cli']) {
  return dir + '/messaging/' + (cli === 'agy' ? 'agy-' : '') + id
}

export function legacyPluginDir(id: string) {
  return authDir + '/messaging/' + id
}

const agyPluginDir = (state: string) => state + '/plugin/.agents/plugins/hwcx'

function writeAgyRules(plugin: string, dir: string, env: Record<string, string | undefined>) {
  const rules = [
    agyLazyToolInstructions,
    agentInstructions(env),
    taggedSystemPrompt(readSystemPrompt(dir)),
  ]
  writeFileSync(plugin + '/rules/AGENTS.md', rules.filter(Boolean).join('\n\n') + '\n', {
    mode: 0o600,
  })
}

export function refreshAgyRules(dir: string, env: Record<string, string | undefined>) {
  for (const { id, provider } of savedAgents(dir)) {
    if (provider !== 'agy') continue
    const plugin = agyPluginDir(messagingDir(dir, id, provider))
    if (existsSync(plugin + '/rules')) writeAgyRules(plugin, dir, env)
  }
}

export function messagingOptions(
  { id, cli, remoteMcpServers = [] }: Target,
  create = false,
  dir = authDir,
  env: Record<string, string | undefined> = process.env,
) {
  if (!/^[a-f0-9]{24}$/.test(id)) return []
  const state = messagingDir(dir, id, cli)
  const workspace = state + '/plugin'
  const path = state + '/token.json'
  let token = readSettings<string>(path, '')
  if (!token) {
    if (!create) return []
    mkdirSync(state, { recursive: true, mode: 0o700 })
    token = crypto.randomUUID()
    writeSettings(path, token)
  }
  const url = 'http://127.0.0.1:3000/mcp/' + id + '/' + token
  const servers = [{ name: 'hwcx', url }, ...remoteMcpServers]
  if (cli === 'codex')
    return servers.flatMap(({ name, url }) => [
      '-c',
      `mcp_servers.${name}.url=${JSON.stringify(url)}`,
    ])
  if (cli === 'claude') {
    const mcpServers = Object.fromEntries(
      servers.map(({ name, url }) => [name, { type: 'http', url }]),
    )
    return ['--mcp-config', JSON.stringify({ mcpServers })]
  }
  if (create) {
    const plugin = agyPluginDir(state)
    mkdirSync(plugin, { recursive: true, mode: 0o700 })
    writeSettings(plugin + '/plugin.json', {
      name: 'hwcx',
      version: '1.0.0',
      description: 'Agent messages',
    })
    writeSettings(plugin + '/mcp_config.json', {
      mcpServers: {
        hwcx: { serverUrl: url, tools: { list_agents: {}, request: {}, respond: {}, notify: {} } },
        ...Object.fromEntries(remoteMcpServers.map(({ name, url }) => [name, { serverUrl: url }])),
      },
    })
    mkdirSync(plugin + '/rules', { recursive: true, mode: 0o700 })
    writeAgyRules(plugin, dir, env)
  }
  return ['--add-dir', workspace]
}

export function validCaller(dir: string, id: string, token: string) {
  if (!/^[a-f0-9]{24}$/.test(id) || !token) return false
  const agent = savedAgents(dir).find((agent) => agent.id === id)
  return (
    !!agent && readSettings(messagingDir(dir, id, agent.provider) + '/token.json', '') === token
  )
}
