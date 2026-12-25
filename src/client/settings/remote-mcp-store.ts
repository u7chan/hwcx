import { computed, signal } from 'hono/jsx/signal'
import type { RegisteredRemoteMcpServer, RemoteMcpCheck, RemoteMcpServer } from '../../shared/mcp'
import { api } from '../api'

const emptyDraft: RemoteMcpServer = { name: '', url: '' }

export const remoteMcpServers = signal<RegisteredRemoteMcpServer[] | null>(null)
export const remoteMcpChecks = signal<Record<string, RemoteMcpCheck | 'checking'>>({})
export const remoteMcpDraft = signal(emptyDraft)
const selectedRemoteMcpName = signal<string | null>(null)
export const selectedRemoteMcp = computed(
  () => remoteMcpServers.value?.find(({ name }) => name === selectedRemoteMcpName.value) ?? null,
)
export const remoteMcpError = signal('')
export const remoteMcpInvalidFields = signal<(keyof RemoteMcpServer)[]>([])
export const savingRemoteMcp = signal(false)

function isEnabled({ name, url }: RemoteMcpServer) {
  return !!remoteMcpServers.value?.some(
    (server) => server.name === name && server.url === url && server.enabled,
  )
}

async function requestServers(
  request: Promise<{ json: () => Promise<unknown> }>,
  failureMessage: string,
) {
  try {
    const data = (await (await request).json()) as
      | { servers: RegisteredRemoteMcpServer[] }
      | { error: string; invalidFields?: (keyof RemoteMcpServer)[] }
    if ('error' in data) {
      remoteMcpError.value = data.error
      remoteMcpInvalidFields.value = data.invalidFields ?? []
    } else {
      remoteMcpServers.value = data.servers
      dismissRemoteMcpError()
      return true
    }
  } catch {
    remoteMcpError.value = failureMessage
  }
  return false
}

export async function checkRemoteMcp(server: RemoteMcpServer) {
  if (remoteMcpChecks.value[server.name] === 'checking') return
  remoteMcpChecks.value = { ...remoteMcpChecks.value, [server.name]: 'checking' }
  let check: RemoteMcpCheck | undefined
  try {
    const response = await api['remote-mcp'][':name'].check.$post({ param: { name: server.name } })
    if (response.ok) check = await response.json()
  } catch {}
  if (!isEnabled(server)) return
  const { [server.name]: _, ...others } = remoteMcpChecks.value
  remoteMcpChecks.value = check ? { ...others, [server.name]: check } : others
  if (!check) remoteMcpError.value = '疎通を確認できませんでした'
}

export function loadRemoteMcpServers() {
  dismissRemoteMcpError()
  return requestServers(
    api['remote-mcp'].$get(),
    'HWCX に登録した MCP の一覧を取得できませんでした',
  )
}

export async function loadRemoteMcp() {
  if (!(await loadRemoteMcpServers())) return
  for (const server of remoteMcpServers.value ?? []) if (server.enabled) void checkRemoteMcp(server)
}

export function selectRemoteMcp(server: RegisteredRemoteMcpServer) {
  selectedRemoteMcpName.value = server.name
}

export function dismissRemoteMcpError() {
  remoteMcpError.value = ''
  remoteMcpInvalidFields.value = []
}

export function editRemoteMcpDraft(changes: Partial<RemoteMcpServer>) {
  remoteMcpDraft.value = { ...remoteMcpDraft.value, ...changes }
  dismissRemoteMcpError()
}

export async function addRemoteMcp() {
  if (savingRemoteMcp.value) return false
  savingRemoteMcp.value = true
  remoteMcpInvalidFields.value = []
  const server = {
    name: remoteMcpDraft.value.name.trim(),
    url: remoteMcpDraft.value.url.trim(),
  }
  const added = await requestServers(
    api['remote-mcp'].$post({ json: server }),
    '追加できませんでした',
  )
  if (added) {
    remoteMcpDraft.value = emptyDraft
    void checkRemoteMcp(server)
  }
  savingRemoteMcp.value = false
  return added
}

export async function setRemoteMcpEnabled(name: string, enabled: boolean) {
  if (savingRemoteMcp.value) return false
  savingRemoteMcp.value = true
  const updated = await requestServers(
    api['remote-mcp'][':name'].$patch({ param: { name }, json: { enabled } }),
    '設定を変更できませんでした',
  )
  if (updated) {
    if (enabled) {
      const server = remoteMcpServers.value?.find((item) => item.name === name)
      if (server) void checkRemoteMcp(server)
    } else {
      const { [name]: _, ...others } = remoteMcpChecks.value
      remoteMcpChecks.value = others
    }
  }
  savingRemoteMcp.value = false
  return updated
}

export async function removeRemoteMcp(name: string) {
  savingRemoteMcp.value = true
  const removed = await requestServers(
    api['remote-mcp'][':name'].$delete({ param: { name } }),
    '削除できませんでした',
  )
  if (removed) {
    const { [name]: _, ...others } = remoteMcpChecks.value
    remoteMcpChecks.value = others
  }
  savingRemoteMcp.value = false
  return removed
}
