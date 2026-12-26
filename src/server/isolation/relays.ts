import { mkdirSync } from 'node:fs'
import type { Server } from 'node:net'
import type { Provider } from '../../shared/project'
import { savedAgents } from '../projects/agents'
import { closeAccessLog, openAccessLog, removeExpiredLogs } from './access-log'
import type { Credentials } from './isolated-cli'
import { isolatedCli } from './isolated-clis'
import { isolatedDir } from './paths'
import { openRelay } from './relay'

const relays = new Map<string, Promise<Server>>()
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
  if (running) return running
  mkdirSync(relayDir(dir, id), { recursive: true, mode: 0o700 })
  const agent = savedAgents(dir).find((item) => item.id === id)
  const log = agent?.isolation && openAccessLog(dir, agent)
  const relay = openRelay(relayDir(dir, id) + '/relay.sock', {
    hosts: isolatedCli(cli).hosts,
    credentials: () => claimCredentials(id),
    record: (host, allowed) => log?.record(host, allowed),
  })
  relays.set(id, relay)
  relay.catch(() => relays.delete(id))
  return relay
}

export async function stopRelay(id: string) {
  unclaimed.delete(id)
  const relay = relays.get(id)
  relays.delete(id)
  ;(await relay?.catch(() => undefined))?.close()
  closeAccessLog(id)
}

export async function restoreRelays(dir: string) {
  removeExpiredLogs(dir)
  for (const { id, provider, isolation } of savedAgents(dir)) {
    if (!isolation) continue
    try {
      await startRelay(dir, { id, cli: provider })
    } catch (error) {
      console.error('isolation relay', id, error)
    }
  }
}
