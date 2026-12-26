import { mkdirSync } from 'node:fs'
import type { Server } from 'node:net'
import type { Provider } from '../../shared/project'
import { savedAgents } from '../projects/agents'
import { closeAccessLog, openAccessLog, recordAccess } from './access-log'
import type { Credentials } from './isolated-cli'
import { isolatedCli } from './isolated-clis'
import { isolatedDir } from './paths'
import { openRelay } from './relay'
import { forgetRecordedCount } from './tool-log'
import { openToolRelay } from './tool-relay'

type Relay = { server: Promise<Server>; tools?: ReturnType<typeof openToolRelay>; dir: string }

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
  const toolSocket = isolatedDir(dir, id) + '/tools.sock'
  const tools = agent?.isolation?.tools && openToolRelay(toolSocket, dir, agent)
  if (agent) openAccessLog(dir, agent)
  const server = openRelay(relayDir(dir, id) + '/relay.sock', {
    hosts: isolatedCli(cli).hosts,
    credentials: () => claimCredentials(id),
    record: (host, allowed) => agent && recordAccess(dir, agent, host, allowed),
    ...(tools ? { toolSocket } : {}),
  })
  relays.set(id, { server, tools, dir })
  server.catch(() => {
    relays.delete(id)
    closeRelay({ tools, dir }, id)
  })
  return server
}

function closeRelay({ tools, dir }: Pick<Relay, 'tools' | 'dir'>, id: string) {
  void tools?.stop(true)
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
  for (const { id, provider, isolation } of savedAgents(dir)) {
    if (!isolation) continue
    try {
      await startRelay(dir, { id, cli: provider })
    } catch (error) {
      console.error('isolation relay', id, error)
    }
  }
}
