import type { RemoteMcpServer } from '../../shared/mcp'
import { readSettings, writeSettings } from '../settings'

export function readRemoteMcp(dir: string) {
  return readSettings<RemoteMcpServer[]>(dir + '/remote-mcp.json', [])
}

export function writeRemoteMcp(dir: string, servers: RemoteMcpServer[]) {
  writeSettings(dir + '/remote-mcp.json', servers)
}
