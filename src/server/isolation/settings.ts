import type { IsolationSettings } from '../../shared/isolation'
import { decrypt, encrypt } from '../environment/encryption'
import { readSettings, writeSettings } from '../settings'

type Stored = {
  claude?: { enabled: boolean; token?: { encrypted: string; registeredAt: number } }
}

const settingsFile = (dir: string) => dir + '/isolation.json'

function readStored(dir: string) {
  return readSettings<Stored>(settingsFile(dir), {}).claude
}

export function readIsolationSettings(dir: string): IsolationSettings {
  const stored = readStored(dir)
  const registeredAt = stored?.token?.registeredAt
  return {
    claude: {
      enabled: !!stored?.enabled,
      agreed: !!stored,
      ...(registeredAt ? { tokenRegisteredAt: registeredAt } : {}),
    },
  }
}

export function setIsolationEnabled(dir: string, enabled: boolean) {
  writeSettings(settingsFile(dir), { claude: { ...readStored(dir), enabled } })
}

export function saveClaudeToken(dir: string, token: string, registeredAt = Date.now()) {
  const enabled = !!readStored(dir)?.enabled
  writeSettings(settingsFile(dir), {
    claude: { enabled, token: { encrypted: encrypt(dir, token), registeredAt } },
  })
}

export function removeClaudeToken(dir: string) {
  const stored = readStored(dir)
  if (stored) writeSettings(settingsFile(dir), { claude: { enabled: stored.enabled } })
}

export function readClaudeToken(dir: string) {
  const stored = readStored(dir)
  if (!stored?.enabled || !stored.token) return
  return decrypt(dir, stored.token.encrypted) ?? undefined
}
