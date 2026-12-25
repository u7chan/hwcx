import type { RegisteredRemoteMcpServer, RemoteMcpServer } from '../../shared/mcp'
import { readSettings, writeSettings } from '../settings'

type StoredRemoteMcpServer = RemoteMcpServer & { enabled?: boolean }

export function readRemoteMcp(dir: string): RegisteredRemoteMcpServer[] {
  return readSettings<StoredRemoteMcpServer[]>(dir + '/remote-mcp.json', []).map(
    ({ name, url, enabled }) => ({ name, url, enabled: enabled !== false }),
  )
}

export function writeRemoteMcp(dir: string, servers: StoredRemoteMcpServer[]) {
  writeSettings(
    dir + '/remote-mcp.json',
    servers.map(({ name, url, enabled }) => ({ name, url, enabled: enabled !== false })),
  )
}
