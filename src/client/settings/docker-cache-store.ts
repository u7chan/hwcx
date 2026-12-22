import { signal } from 'hono/jsx/signal'
import type { DockerCache } from '../../shared/docker-cache'
import { api } from '../api'
import { showCommandFailure } from '../dialog-store'

export const dockerCache = signal<DockerCache | null>(null)
export const pruningDockerCache = signal(false)

export async function loadDockerCache() {
  try {
    const response = await api['docker-cache'].$get()
    if (response.ok) dockerCache.value = await response.json()
  } catch {}
}

export async function pruneDockerCache() {
  if (pruningDockerCache.value) return
  pruningDockerCache.value = true
  try {
    const response = await api['docker-cache'].prune.$post()
    const result = await response.json()
    if ('error' in result) showCommandFailure(result.error, result.errorTail)
  } catch {
    showCommandFailure('ビルドキャッシュの削除結果を確認できませんでした', '')
  }
  await loadDockerCache()
  pruningDockerCache.value = false
}
