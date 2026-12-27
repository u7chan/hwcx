import { mkdirSync } from 'node:fs'
import type { Server } from 'node:net'
import type { Provider } from '../../shared/project'
import { savedAgents } from '../projects/agents'
import { closeAccessLog, openAccessLog, recordAccess } from './access-log'
import { toolPath, type Credentials } from './isolated-cli'
import { isolatedCli } from './isolated-clis'
import { isolatedDir } from './paths'
import { nameOutputFolder } from './output-folder'
import { openRelay } from './relay'
import { forgetRecordedCount } from './tool-log'
import { keepNameInUsageLog } from './usage-log'
import { openToolRelay } from './tool-relay'

type Relay = {
  server: Promise<Server>
  upstreams: { stop(force?: boolean): unknown }[]
  dir: string
}

export const folderEvents = new EventTarget()
const relays = new Map<string, Relay>()
const unclaimed = new Map<string, Credentials>()

function claimCredentials(id: string) {
  const credentials = unclaimed.get(id)
  unclaimed.delete(id)
  return credentials
}

export function offerCredentials(id: string, credentials: Credentials) {
  unclaimed.set(id, credentials)
}

export function relayDir(dir: string, id: string) {
  return isolatedDir(dir, id) + '/relay'
}

export function startRelay(dir: string, { id, cli }: { id: string; cli: Provider }) {
  const running = relays.get(id)
  if (running) return running.server
  mkdirSync(relayDir(dir, id), { recursive: true, mode: 0o700 })
  const agent = savedAgents(dir).find((item) => item.id === id && item.isolation)
  const { hosts, modelRelay } = isolatedCli(cli)
  const record = (host: string, allowed: boolean) =>
    agent && recordAccess(dir, agent, host, allowed)
  const upstreams: Relay['upstreams'] = []
  const sockets: Record<string, string> = {}
  if (agent?.isolation?.tools) {
    sockets[toolPath] = isolatedDir(dir, id) + '/tools.sock'
    upstreams.push(openToolRelay(sockets[toolPath], dir, agent))
  }
  if (modelRelay) {
    const { path, host, open } = modelRelay
    sockets[path] = isolatedDir(dir, id) + '/model.sock'
    upstreams.push(open(sockets[path], dir, () => record(host, true)))
  }
  if (agent) openAccessLog(dir, agent)
  const server = openRelay(relayDir(dir, id) + '/relay.sock', {
    hosts,
    createFolder: agent?.isolation?.agentCreatesFolder
      ? (name) => {
          if (!nameOutputFolder(dir, id, name)) return false
          agent.name = name
          agent.isolation!.folder = name
          keepNameInUsageLog(dir, id, name, name)
          folderEvents.dispatchEvent(new Event('named'))
          return true
        }
      : undefined,
    credentials: () => claimCredentials(id),
    record,
    sockets,
  })
  relays.set(id, { server, upstreams, dir })
  server.catch(() => {
    relays.delete(id)
    closeRelay({ upstreams, dir }, id)
  })
  return server
}

function closeRelay({ upstreams, dir }: Pick<Relay, 'upstreams' | 'dir'>, id: string) {
  for (const upstream of upstreams) void upstream.stop(true)
  forgetRecordedCount(dir, id)
  closeAccessLog(dir, id)
}

export async function stopRelay(id: string) {
  unclaimed.delete(id)
  const relay = relays.get(id)
  if (!relay) return
  relays.delete(id)
  closeRelay(relay, id)
  ;(await relay.server.catch(() => undefined))?.close()
}

export async function restoreRelays(dir: string) {
  for (const { id, provider, isolation, paused } of savedAgents(dir)) {
    if (!isolation || paused) continue
    try {
      await startRelay(dir, { id, cli: provider })
    } catch (error) {
      console.error('isolation relay', id, error)
    }
  }
}
