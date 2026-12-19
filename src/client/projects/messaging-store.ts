import { publicAgentId } from '../../shared/messaging'
import { signal } from 'hono/jsx/signal'
import type { SendApproval } from '../../shared/messaging'
import { api } from '../api'
import { openUpdateStream } from '../update-stream'
import { copyText } from './copy-button'

export const approval = signal<SendApproval | null>(null)
export const notice = signal('')
let timer: number

function notify(text: string) {
  notice.value = text
  clearTimeout(timer)
  timer = window.setTimeout(() => (notice.value = ''), 2000)
}

export async function copyAgentId(id: string, button: HTMLButtonElement) {
  const copied = await copyText(publicAgentId(id), button).catch(() => false)
  notify(copied ? 'エージェント ID をコピーしました' : 'コピーできませんでした')
}

export function watchApprovals() {
  openUpdateStream<{ request: SendApproval | null }>(
    '/api' + api.approval.$path(),
    ({ request }) => (approval.value = request),
    () => (approval.value = null),
  )
}

export async function decide(id: string, allow: boolean) {
  try {
    const response = await api.approval.$post({ json: { id, allow } })
    if (response.status === 409) notify('確認の期限が切れたか、すでに回答済みです')
    else if (!response.ok) throw new Error()
    if (approval.value?.id === id) approval.value = null
  } catch {
    notify('回答を送信できませんでした')
  }
}
