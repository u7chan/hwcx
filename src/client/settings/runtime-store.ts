import { signal } from 'hono/jsx/signal'
import { api } from '../api'
import { coreStatus } from '../core/core-store'
import { pageRevision } from '../core/revision-store'
import type { Runtime } from '../../shared/runtime'

export type RuntimeItem = { label: string; value: string; missing?: boolean }
export type RuntimeSection = { title: string; items: RuntimeItem[] }

export const runtime = signal<Runtime | null | undefined>(undefined)

export async function loadRuntime() {
  try {
    const response = await api.runtime.$get()
    if (!response.ok) throw new Error()
    runtime.value = await response.json()
  } catch {
    runtime.value = null
  }
}

export function runtimeSections(info: Runtime): RuntimeSection[] {
  const { user } = info
  return [
    {
      title: 'HWCX',
      items: [
        { label: 'HWCX', value: pageRevision },
        { label: 'Bun', value: info.bun },
        { label: 'herdr-core', value: coreStatus.value },
      ],
    },
    {
      title: 'システム',
      items: [
        { label: 'OS', value: info.os },
        { label: 'ホスト名', value: info.hostname },
        { label: 'カーネル', value: info.kernel },
      ],
    },
    {
      title: 'ユーザー',
      items: [
        { label: 'ユーザー', value: user.name },
        { label: 'UID / GID', value: user.uid + ' / ' + user.gid },
        { label: 'グループ', value: user.groups.join(' ') },
        { label: 'ホーム', value: user.home },
        ...(user.shell ? [{ label: 'シェル', value: user.shell }] : []),
        { label: 'sudo', value: user.hasSudo ? 'あり' : 'なし', missing: !user.hasSudo },
      ],
    },
    {
      title: 'ツール',
      items: info.tools.map(({ name, version }) => ({ label: name, value: version })),
    },
  ]
}

export function runtimeText(sections: RuntimeSection[]) {
  return sections
    .flatMap(({ items }) => items.map(({ label, value }) => label + ' ' + value))
    .join('\n')
}
