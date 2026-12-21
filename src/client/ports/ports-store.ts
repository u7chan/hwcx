import { effect, signal } from 'hono/jsx/signal'
import type { PreviewPort, PreviewPorts } from '../../shared/ports'
import { api } from '../api'
import { agentStatuses } from '../projects/agent-status-store'

export const previewPorts = signal<PreviewPorts | null>(null)
export const portsError = signal('')
export const loadingPorts = signal(false)

export async function loadPorts() {
  loadingPorts.value = true
  try {
    const response = await api.ports.$get()
    if (Number(response.status) === 401) portsError.value = '再ログインしてください'
    else {
      const data = await response.json()
      if ('error' in data) portsError.value = data.error
      else {
        previewPorts.value = data
        portsError.value = ''
      }
    }
  } catch {
    portsError.value = 'ポートの一覧を取得できません'
  } finally {
    loadingPorts.value = false
  }
}

async function requestStop({ port, pid }: PreviewPort) {
  try {
    const response = await api.ports.stop.$post({ json: { port, pid } })
    if (Number(response.status) === 401) return '再ログインしてください'
    if (response.ok || response.status === 404) return ''
    return ((await response.json()) as { error: string }).error
  } catch {
    return '止められませんでした。もう一度お試しください'
  }
}

export async function stopPorts(ports: PreviewPort[]) {
  try {
    const failures = await Promise.all(ports.map(requestStop))
    return failures.find(Boolean) ?? ''
  } finally {
    await loadPorts()
  }
}

export function previewUrl(port: number, templates: string[]) {
  const urls = templates.map((template) => template.replaceAll('{port}', String(port)))
  const sameHost = urls.find((url) => URL.parse(url)?.hostname === location.hostname)
  return sameHost ?? urls[0] ?? `http://${location.hostname}:${port}`
}

export function watchPorts() {
  effect(() => {
    void agentStatuses.value
    void loadPorts()
  })
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) void loadPorts()
  })
}
