import type { ChatGptLogin, IsolatedProvider, IsolationSettings } from '../../shared/isolation'
import { decrypt, encrypt } from '../environment/encryption'
import { readSettings, writeSettings } from '../settings'
import { isAgyLoggedIn } from './agy-login'

export type ChatGptTokens = { access: string; refresh: string }
export type StoredChatGptLogin = ChatGptLogin & {
  clientId: string
  subject: string
  accessExpiresAt: number
  tokens?: ChatGptTokens
}

type Stored = {
  chatGptHostId?: string
  claude?: { enabled: boolean; token?: { encrypted: string; registeredAt: number } }
  agy?: { enabled: boolean }
  codex?: {
    enabled: boolean
    login?: Omit<StoredChatGptLogin, 'tokens'> & { encryptedTokens?: string }
  }
}

const settingsFile = (dir: string) => dir + '/isolation.json'

function readStored(dir: string) {
  return readSettings<Stored>(settingsFile(dir), {})
}

function shownLogin({ account, loggedInAt, expiresAt }: ChatGptLogin): ChatGptLogin {
  return { account, loggedInAt, expiresAt }
}

export function readIsolationSettings(dir: string, agyLoggedIn = isAgyLoggedIn()) {
  const stored = readStored(dir)
  const mode = (cli: IsolatedProvider) => ({
    enabled: !!stored[cli]?.enabled,
    agreed: !!stored[cli],
  })
  const registeredAt = stored.claude?.token?.registeredAt
  const login = stored.codex?.login
  return {
    claude: { ...mode('claude'), ...(registeredAt ? { tokenRegisteredAt: registeredAt } : {}) },
    agy: { ...mode('agy'), loggedIn: agyLoggedIn },
    codex: { ...mode('codex'), ...(login ? { login: shownLogin(login) } : {}) },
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

export function chatGptHostId(dir: string) {
  const stored = readStored(dir)
  if (stored.chatGptHostId) return stored.chatGptHostId
  const chatGptHostId = 'urn:uuid:' + crypto.randomUUID()
  writeSettings(settingsFile(dir), { ...stored, chatGptHostId })
  return chatGptHostId
}

export function readChatGptLogin(dir: string): StoredChatGptLogin | undefined {
  const login = readStored(dir).codex?.login
  if (!login) return
  const { encryptedTokens, ...rest } = login
  const tokens = encryptedTokens && decrypt(dir, encryptedTokens)
  return { ...rest, ...(tokens ? { tokens: JSON.parse(tokens) as ChatGptTokens } : {}) }
}

export function saveChatGptLogin(dir: string, { tokens, ...login }: StoredChatGptLogin) {
  const encryptedTokens = tokens && encrypt(dir, JSON.stringify(tokens))
  const stored = readStored(dir)
  writeSettings(settingsFile(dir), {
    ...stored,
    codex: {
      enabled: !!stored.codex?.enabled,
      login: { ...login, ...(encryptedTokens ? { encryptedTokens } : {}) },
    },
  })
}

export function removeChatGptLogin(dir: string) {
  const { codex, ...others } = readStored(dir)
  if (codex) writeSettings(settingsFile(dir), { ...others, codex: { enabled: codex.enabled } })
}
