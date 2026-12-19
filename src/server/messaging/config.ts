import { mkdirSync } from 'node:fs'
import { authDir } from '../auth/credentials'
import type { Target } from '../projects/agents'
import { readSettings, writeSettings } from '../settings'

export function messagingOptions({ id, cli }: Target, create = false, dir = authDir) {
  if (!/^[a-f0-9]{24}$/.test(id)) return []
  const workspace = dir + '/messaging/' + id
  const path = workspace + '/token.json'
  let token = readSettings<string>(path, '')
  if (!token) {
    if (!create) return []
    mkdirSync(workspace, { recursive: true, mode: 0o700 })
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
      mcpServers: { hwcx: { serverUrl: url, tools: { list_agents: {}, send_message: {} } } },
    })
  }
  return ['--add-dir', workspace]
}

export function validCaller(dir: string, id: string, token: string) {
  return (
    /^[a-f0-9]{24}$/.test(id) &&
    !!token &&
    readSettings(dir + '/messaging/' + id + '/token.json', '') === token
  )
}
