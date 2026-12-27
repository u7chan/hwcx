import { signal } from 'hono/jsx/signal'
import { api } from '../api'
import { coreStatus } from '../core/core-store'
import { pageRevision } from '../core/revision-store'
import type { Runtime } from '../../shared/runtime'

type RuntimeItem = { label: string; value: string; missing?: boolean }
type RuntimeSection = { title: string; items: RuntimeItem[] }

export const isolated = signal(false)
type RuntimeInfo = Runtime | 'building' | 'missing'
export const runtime = signal<RuntimeInfo | null | undefined>(undefined)
let request = 0

export async function loadRuntime(showIsolated = false) {
  const id = ++request
  isolated.value = showIsolated
  runtime.value = undefined
  try {
    const response = showIsolated ? await api.runtime.isolated.$get() : await api.runtime.$get()
    if (!response.ok) throw new Error()
    const result = await response.json()
    if (id === request) runtime.value = result
  } catch {
    if (id === request) runtime.value = null
  }
}

export function runtimeSections(info: RuntimeInfo): RuntimeSection[] {
  if (typeof info === 'string')
    return [
      {
        title: '隔離イメージ',
        items: [{ label: '状態', value: info === 'missing' ? '未作成' : '作成中' }],
      },
    ]
  const { user, image } = info
  return [
    image
      ? {
          title: '隔離イメージ',
          items: [
            { label: '状態', value: '作成済み' },
            { label: 'サイズ', value: Math.round(image.size / 1000000) + ' MB' },
            { label: '作成日時', value: new Date(image.created).toLocaleString('ja-JP') },
            { label: 'Bun', value: info.bun },
          ],
        }
      : {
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
        ...(info.hostname ? [{ label: 'ホスト名', value: info.hostname }] : []),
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
