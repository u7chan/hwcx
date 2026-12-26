import { mkdirSync } from 'node:fs'
import type { Server } from 'node:net'
import { savedAgents } from '../projects/agents'
import { isolatedDir } from './paths'
import { openRelay } from './relay'

const claudeHosts = ['api.anthropic.com']
const relays = new Map<string, Promise<Server>>()
const unclaimedTokens = new Map<string, string>()

function claimToken(id: string) {
  const token = unclaimedTokens.get(id)
  unclaimedTokens.delete(id)
  return token ? { CLAUDE_CODE_OAUTH_TOKEN: token } : undefined
}

export function offerToken(id: string, token: string) {
  unclaimedTokens.set(id, token)
}

export function relayDir(dir: string, id: string) {
  return isolatedDir(dir, id) + '/relay'
}

export function startRelay(dir: string, id: string) {
  const running = relays.get(id)
  if (running) return running
  mkdirSync(relayDir(dir, id), { recursive: true, mode: 0o700 })
  const relay = openRelay(relayDir(dir, id) + '/relay.sock', {
    hosts: claudeHosts,
    credentials: () => claimToken(id),
  })
  relays.set(id, relay)
  relay.catch(() => relays.delete(id))
  return relay
}

export async function stopRelay(id: string) {
  unclaimedTokens.delete(id)
  const relay = relays.get(id)
  relays.delete(id)
  ;(await relay?.catch(() => undefined))?.close()
}

export async function restoreRelays(dir: string) {
  for (const { id, isolation } of savedAgents(dir)) {
    if (!isolation) continue
    try {
      await startRelay(dir, id)
    } catch (error) {
      console.error('isolation relay', id, error)
    }
  }
}
