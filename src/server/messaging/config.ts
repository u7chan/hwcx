import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { isIP } from 'node:net'
import { resolve } from 'node:path'
import { authDir } from '../auth/credentials'
import { localAddress } from '../local-address'
import { isGeneratedAgentId } from '../projects/agent-id'
import { savedAgents, type Target } from '../projects/agents'
import { readSettings, writeSettings } from '../settings'
import {
  readSystemPrompt,
  taggedSystemPrompt,
  untaggedSystemPrompt,
} from '../system-prompt/system-prompt'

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

const environmentCommand = resolve(import.meta.dir, '../../../bin/hwcx-env')

const environmentInstructions = `The user registers environment variables and secrets in hwcx. They reach only commands prefixed with ${environmentCommand} --, for example: ${environmentCommand} -- bun run dev. Run it in the app's own folder, because values depend on the current folder. Values already set in the shell win, for example: PORT=3101 ${environmentCommand} -- bun run dev. To see the available names, run ${environmentCommand} list. If a name is missing, ask the user to add it from 環境変数 in the project menu or settings of hwcx, never in the chat. Create a .env file only when a tool requires the file. Never print secrets, encode them, or save them to files; check only whether they are set.`

const isolatedContentInstructions =
  'When serving a folder made by an isolated agent (隔離エージェント), serve it only as static files. Never run its code, builds or package scripts, and never change its files. First check that it contains no symbolic links; if it does, or you cannot check, do not serve it and tell the user. Make an exception only when the user explicitly asks for it. This does not apply to other folders.'

export function agentInstructions(env: Record<string, string | undefined> = process.env) {
  return [
    respondInstructions,
    environmentInstructions,
    isolatedContentInstructions,
    devServerPreviewInstructions(env),
  ]
    .filter(Boolean)
    .join('\n\n')
}

const agyLazyToolInstructions =
  'The hwcx tools are lazy MCP tools, so they are available even when they are missing from your tool declarations. Call respond through call_mcp_tool with ServerName "hwcx_hwcx", ToolName "respond" and Arguments {"requestId": REQUEST_ID, "text": RESULT}.'

const agyRespondFallbackInstructions =
  'If calling the hwcx respond tool through call_mcp_tool fails with "unknown tool", call_mcp_tool stays unavailable until this turn ends, so do not retry it yourself. Instead, use define_subagent with EnableMCPTools set to true, then invoke_subagent to make the same respond call with the text unchanged, and confirm that it returned sent or queued. Never read the hwcx server URL from mcp_config.json or call it over HTTP.'

export function messagingDir(dir: string, id: string, cli: Target['cli']) {
  return dir + '/messaging/' + (cli === 'agy' ? 'agy-' : '') + id
}

export function legacyPluginDir(id: string) {
  return authDir + '/messaging/' + id
}

const agyPluginDir = (state: string) => state + '/plugin/.agents/plugins/hwcx'
const agyRulesFile = (plugin: string) => plugin + '/rules/AGENTS.md'

export function launchedAgySystemPrompt(id: string, dir = authDir) {
  const rules = agyRulesFile(agyPluginDir(messagingDir(dir, id, 'agy')))
  return (existsSync(rules) && untaggedSystemPrompt(readFileSync(rules, 'utf8'))) || ''
}

export function messagingOptions(
  { id, cli, remoteMcpServers = [] }: Target,
  create = false,
  dir = authDir,
  env: Record<string, string | undefined> = process.env,
) {
  if (!isGeneratedAgentId(id)) return []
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
  const url = 'http://' + localAddress + '/mcp/' + id + '/' + token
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
    const rules = [
      agyLazyToolInstructions,
      agyRespondFallbackInstructions,
      agentInstructions(env),
      taggedSystemPrompt(readSystemPrompt(dir, env)),
    ]
    writeFileSync(agyRulesFile(plugin), rules.filter(Boolean).join('\n\n') + '\n', { mode: 0o600 })
  }
  return ['--add-dir', workspace]
}

export function validCaller(dir: string, id: string, token: string) {
  if (!isGeneratedAgentId(id) || !token) return false
  const agent = savedAgents(dir).find((agent) => agent.id === id)
  return (
    !!agent && readSettings(messagingDir(dir, id, agent.provider) + '/token.json', '') === token
  )
}
