import type { IsolatedProvider, IsolationSettings } from '../../shared/isolation'
import { decrypt, encrypt } from '../environment/encryption'
import { readSettings, writeSettings } from '../settings'
import { isAgyLoggedIn } from './agy-login'

type Stored = {
  claude?: { enabled: boolean; token?: { encrypted: string; registeredAt: number } }
  agy?: { enabled: boolean }
}

const settingsFile = (dir: string) => dir + '/isolation.json'

function readStored(dir: string) {
  return readSettings<Stored>(settingsFile(dir), {})
}

export function readIsolationSettings(dir: string, agyLoggedIn = isAgyLoggedIn()) {
  const stored = readStored(dir)
  const mode = (cli: IsolatedProvider) => ({
    enabled: !!stored[cli]?.enabled,
    agreed: !!stored[cli],
  })
  const registeredAt = stored.claude?.token?.registeredAt
  return {
    claude: { ...mode('claude'), ...(registeredAt ? { tokenRegisteredAt: registeredAt } : {}) },
    agy: { ...mode('agy'), loggedIn: agyLoggedIn },
  } satisfies IsolationSettings
}

export function setIsolationEnabled(dir: string, cli: IsolatedProvider, enabled: boolean) {
  const stored = readStored(dir)
  writeSettings(settingsFile(dir), { ...stored, [cli]: { ...stored[cli], enabled } })
}

export function saveClaudeToken(dir: string, token: string, registeredAt = Date.now()) {
  const stored = readStored(dir)
  writeSettings(settingsFile(dir), {
    ...stored,
    claude: {
      enabled: !!stored.claude?.enabled,
      token: { encrypted: encrypt(dir, token), registeredAt },
    },
  })
}

export function removeClaudeToken(dir: string) {
  const { claude, ...others } = readStored(dir)
  if (claude) writeSettings(settingsFile(dir), { ...others, claude: { enabled: claude.enabled } })
}

export function readClaudeToken(dir: string) {
  const { claude } = readStored(dir)
  if (!claude?.enabled || !claude.token) return
  return decrypt(dir, claude.token.encrypted) ?? undefined
}
