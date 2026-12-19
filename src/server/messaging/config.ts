import { mkdirSync } from 'node:fs'
import { authDir } from '../auth/credentials'
import { savedAgents, type Target } from '../projects/agents'
import { readSettings, writeSettings } from '../settings'

export function messagingDir(dir: string, id: string, cli: Target['cli']) {
  return dir + '/messaging/' + (cli === 'agy' ? 'agy-' : '') + id
}

export function legacyPluginDir(id: string) {
  return authDir + '/messaging/' + id
}

export function messagingOptions({ id, cli }: Target, create = false, dir = authDir) {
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
  if (cli === 'codex') return ['-c', 'mcp_servers.hwcx.url=' + JSON.stringify(url)]
  if (cli === 'claude')
    return ['--mcp-config', JSON.stringify({ mcpServers: { hwcx: { type: 'http', url } } })]
  if (create) {
    const plugin = workspace + '/.agents/plugins/hwcx'
    mkdirSync(plugin, { recursive: true, mode: 0o700 })
    writeSettings(plugin + '/plugin.json', {
      name: 'hwcx',
      version: '1.0.0',
      description: 'Agent messages',
    })
    writeSettings(plugin + '/mcp_config.json', {
      mcpServers: {
        hwcx: { serverUrl: url, tools: { list_agents: {}, request: {}, respond: {}, notify: {} } },
      },
    })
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
