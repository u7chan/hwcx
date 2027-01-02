import { signal } from 'hono/jsx/signal'
import type { DisplayedMessage } from '../../server/conversation/command-output'
import { api } from '../api'
import { showMessage } from '../dialog-store'
import { appSettings } from '../settings/app-settings-store'
import { conversationHtml } from './conversation-export'
import type { HistoryMessage } from './history-store'
import { worktreePath, type WorktreeRef } from './projects-store'

export const exportingAgentId = signal<string | null>(null)

class ExportError extends Error {}

async function readWholeConversation(agentId: string) {
  const response = await api.conversation.history.$get({ query: { agentId } })
  const latest = await response.json()
  if (!('olderVersion' in latest)) throw new ExportError('会話履歴を取得できません')
  const messages = [...latest.messages]
  const conversation = latest.sessionId ?? latest.threadPrefix
  const head = messages[0]?.id
  let { before } = latest
  while (before && head) {
    const olderResponse = await api.conversation.history.$get({
      query: { agentId, before, conversation, head, version: latest.olderVersion },
    })
    const older = await olderResponse.json()
    if (!('messages' in older))
      throw new ExportError(
        Number(olderResponse.status) === 409
          ? '保存中に会話が更新されました。もう一度お試しください'
          : '過去の会話を取得できませんでした',
      )
    messages.unshift(...older.messages)
    before = older.before
  }
  return messages
}

function withoutOutput({
  text,
  outputStatus: _outputStatus,
  outputVersion: _outputVersion,
  ...message
}: DisplayedMessage): HistoryMessage {
  return { ...message, content: signal(text), output: undefined, reveal: false, queued: false }
}

async function loadStyles() {
  const response = await fetch('/static/index.css')
  if (!response.ok) throw new ExportError('画面のスタイルを取得できませんでした')
  return (await response.text()).replace(/@font-face\s*\{[^}]*\}/g, '')
}

function dataUrl(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

async function loadImage(source: string) {
  try {
    const response = await fetch(source)
    const blob = await response.blob()
    return response.ok && blob.type.startsWith('image/') ? await dataUrl(blob) : null
  } catch {
    return null
  }
}

function fileName(title: string, timeMs: number) {
  const time = new Date(timeMs - new Date(timeMs).getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 16)
    .replace('T', '_')
    .replace(':', '')
  return `${title.replace(/[\\/:*?"<>|\s]+/g, '_')}_${time}.html`
}

function download(file: Blob, name: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(file)
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
}

export async function exportConversation(agent: WorktreeRef & { id: string }, title: string) {
  if (exportingAgentId.peek()) return
  const agentId = agent.id
  const workspacePath = worktreePath(agent)
  exportingAgentId.value = agentId
  try {
    const [messages, styles] = await Promise.all([readWholeConversation(agentId), loadStyles()])
    const exportedAtMs = Date.now()
    const html = await conversationHtml({
      title,
      messages: messages.map(withoutOutput),
      showTools: appSettings.peek().showToolCalls,
      workspacePath,
      exportedAtMs,
      styles,
      loadImage,
    })
    download(html, fileName(title, exportedAtMs))
  } catch (error) {
    showMessage(error instanceof ExportError ? error.message : '会話を保存できませんでした')
  } finally {
    exportingAgentId.value = null
  }
}
