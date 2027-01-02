import { computed, signal } from 'hono/jsx/signal'
import type { RegisteredRemoteMcpServer, RemoteMcpCheck, RemoteMcpServer } from '../../shared/mcp'
import { api } from '../api'
import { createOrderSaver } from './order-saver'

const emptyDraft: RemoteMcpServer = { name: '', url: '' }

export const remoteMcpServers = signal<RegisteredRemoteMcpServer[] | null>(null)
export const remoteMcpChecks = signal(createChecks())
export const remoteMcpDraft = signal(emptyDraft)
export const hasUnsavedRemoteMcp = computed(
  () => !!(remoteMcpDraft.value.name.trim() || remoteMcpDraft.value.url.trim()),
)
const selectedRemoteMcpName = signal<string | null>(null)
export const selectedRemoteMcp = computed(
  () => remoteMcpServers.value?.find(({ name }) => name === selectedRemoteMcpName.value) ?? null,
)
export const remoteMcpError = signal('')
export const remoteMcpInvalidFields = signal<(keyof RemoteMcpServer)[]>([])
export const savingRemoteMcp = signal(false)

let nextCheckId = 0
const checkEntries = new Map<string, { id: number; url: string }>()

type RemoteMcpChecks = Record<string, RemoteMcpCheck | 'checking'>

function createChecks(source?: RemoteMcpChecks): RemoteMcpChecks {
  return Object.assign(Object.create(null), source)
}

function pruneChecks(servers: RegisteredRemoteMcpServer[]) {
  const enabledUrls = new Map(
    servers.filter(({ enabled }) => enabled).map(({ name, url }) => [name, url]),
  )
  const kept = createChecks(remoteMcpChecks.value)
  for (const [name, entry] of checkEntries) {
    if (enabledUrls.get(name) === entry.url) continue
    checkEntries.delete(name)
    delete kept[name]
  }
  remoteMcpChecks.value = kept
}

const { reorder: reorderRemoteMcp, beginFetch } = createOrderSaver({
  items: remoteMcpServers,
  key: 'name',
  requestSave: (names) => api['remote-mcp'].order.$put({ json: { ids: names } }),
  error: remoteMcpError,
})
export { reorderRemoteMcp }

async function requestServers(
  request: Promise<{ json: () => Promise<unknown> }>,
  failureMessage: string,
) {
  const keepLatestOrder = beginFetch()
  try {
    const data = (await (await request).json()) as
      | { servers: RegisteredRemoteMcpServer[] }
      | { error: string; invalidFields?: (keyof RemoteMcpServer)[] }
    if ('error' in data) {
      remoteMcpError.value = data.error
      remoteMcpInvalidFields.value = data.invalidFields ?? []
    } else {
      remoteMcpServers.value = keepLatestOrder(data.servers)
      pruneChecks(data.servers)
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
  const id = ++nextCheckId
  checkEntries.set(server.name, { id, url: server.url })
  const pending = createChecks(remoteMcpChecks.value)
  pending[server.name] = 'checking'
  remoteMcpChecks.value = pending
  let check: RemoteMcpCheck | undefined
  try {
    const response = await api['remote-mcp'][':name'].check.$post({ param: { name: server.name } })
    if (response.ok) check = await response.json()
  } catch {}
  if (checkEntries.get(server.name)?.id !== id) return
  const checks = createChecks(remoteMcpChecks.value)
  if (check) checks[server.name] = check
  else {
    delete checks[server.name]
    checkEntries.delete(server.name)
    remoteMcpError.value = '疎通を確認できませんでした'
  }
  remoteMcpChecks.value = checks
}

export function loadRemoteMcpServers() {
  dismissRemoteMcpError()
  return requestServers(api['remote-mcp'].$get(), '動的 MCP の一覧を取得できませんでした')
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
  if (updated && enabled) {
    const server = remoteMcpServers.value?.find((item) => item.name === name)
    if (server) void checkRemoteMcp(server)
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
  savingRemoteMcp.value = false
  return removed
}
