import { signal } from 'hono/jsx/signal'
import type { RemoteMcpCheck, RemoteMcpServer } from '../../shared/mcp'
import { api } from '../api'

const emptyDraft: RemoteMcpServer = { name: '', url: '' }

export const remoteMcpServers = signal<RemoteMcpServer[] | null>(null)
export const remoteMcpChecks = signal<Record<string, RemoteMcpCheck | 'checking'>>({})
export const remoteMcpDraft = signal(emptyDraft)
export const remoteMcpError = signal('')
export const savingRemoteMcp = signal(false)

function isRegistered({ name, url }: RemoteMcpServer) {
  return !!remoteMcpServers.value?.some((server) => server.name === name && server.url === url)
}

async function requestServers(
  request: Promise<{ status: number; json: () => Promise<unknown> }>,
  failureMessage: string,
) {
  try {
    const response = await request
    if (response.status === 401) remoteMcpError.value = '再ログインしてください'
    else {
      const data = (await response.json()) as { servers: RemoteMcpServer[] } | { error: string }
      if ('error' in data) remoteMcpError.value = data.error
      else {
        remoteMcpServers.value = data.servers
        remoteMcpError.value = ''
        return true
      }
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
  if (!isRegistered(server)) return
  const { [server.name]: _, ...others } = remoteMcpChecks.value
  remoteMcpChecks.value = check ? { ...others, [server.name]: check } : others
  if (!check) remoteMcpError.value = '疎通を確認できませんでした'
}

export async function loadRemoteMcp() {
  if (!(await requestServers(api['remote-mcp'].$get(), '一覧を取得できませんでした'))) return
  for (const server of remoteMcpServers.value ?? []) void checkRemoteMcp(server)
}

export function dismissRemoteMcpError() {
  remoteMcpError.value = ''
}

export function editRemoteMcpDraft(changes: Partial<RemoteMcpServer>) {
  remoteMcpDraft.value = { ...remoteMcpDraft.value, ...changes }
  dismissRemoteMcpError()
}

export async function addRemoteMcp() {
  if (savingRemoteMcp.value) return
  savingRemoteMcp.value = true
  const server = {
    name: remoteMcpDraft.value.name.trim(),
    url: remoteMcpDraft.value.url.trim(),
  }
  if (await requestServers(api['remote-mcp'].$post({ json: server }), '追加できませんでした')) {
    remoteMcpDraft.value = emptyDraft
    void checkRemoteMcp(server)
  }
  savingRemoteMcp.value = false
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
