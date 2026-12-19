import { parseAgentMessage, shortAgentId } from '../../shared/messaging'
import { projectsState, agentIconPath } from './projects-store'
import { memo } from 'hono/jsx/dom'
import { formatClock } from './clock'
import { splitCommandNames } from './command-names'
import { CopyButton } from './copy-button'
import { formatElapsed } from './elapsed'
import { FileLinks } from './file-preview'
import { openCommitPreview } from './file-preview-store'
import type { HistoryMessage } from './history-store'
import { ImagePreview } from './image-preview'
import { Markdown } from './markdown'
import { ReferenceChip } from './reference-chip'
import { StrokeIcon, fileIconPath } from './stroke-icon'
import './message-item.css'

function AssistantBody({ message }: { message: HistoryMessage }) {
  return (
    <>
      <Markdown
        text={message.content.value}
        reveal={message.reveal}
        commits={message.commits}
        openCommit={(hash) => void openCommitPreview(hash)}
      />
      {!!message.images?.length && (
        <div class="message-images generated-images">
          {message.images.map((src, index) => (
            <ImagePreview key={index} src={src} alt={`生成画像${index + 1}`} />
          ))}
        </div>
      )}
      {!!message.links?.length && <FileLinks links={message.links} />}
    </>
  )
}

function messageClass(message: HistoryMessage) {
  if (message.role === 'user')
    return message.queued || message.sending
      ? 'message user-message queued-message'
      : 'message user-message'
  if (message.role === 'command')
    return message.ranBy === 'user'
      ? 'message command-message user-command'
      : 'message command-message'
  if (message.role === 'notification') return 'message command-message'
  return 'message'
}

const taskStatusLabels: Record<string, string | undefined> = {
  completed: 'タスク完了',
  failed: 'タスク失敗',
  stopped: 'タスク停止',
}

const longCommandMs = 1000

function CommandBody({ message }: { message: HistoryMessage }) {
  return (
    <details data-failed={message.commandFailed || message.taskStatus === 'failed' || undefined}>
      <summary
        onClick={(event) => {
          if (!event.detail || !(event.currentTarget instanceof HTMLElement)) return
          const selection = window.getSelection()
          if (
            selection &&
            !selection.isCollapsed &&
            selection.containsNode(event.currentTarget, true)
          )
            event.preventDefault()
        }}
      >
        <span class="command-text">
          <StrokeIcon path="m9 6 6 6-6 6" size={14} strokeWidth={2.2} />
          {message.description && <span class="command-description">{message.description}</span>}
          <span class="command-line">
            {message.role === 'notification' ? (
              <span class="task-status">
                {taskStatusLabels[message.taskStatus ?? ''] ?? 'タスク通知'}
              </span>
            ) : (
              !message.slashCommand && '$ '
            )}
            {message.role === 'command' && !message.slashCommand
              ? splitCommandNames(message.content.value).map(({ text, isName }) =>
                  isName ? <span class="command-name">{text}</span> : text,
                )
              : message.content.value}
          </span>
        </span>
        {!!message.exitCode && (
          <small class="command-meta exit-code">exit {message.exitCode}</small>
        )}
        {message.durationMs != null && message.durationMs >= longCommandMs && (
          <small class="command-meta">{formatElapsed(message.durationMs)}</small>
        )}
      </summary>
      {message.output && <pre>{message.output}</pre>}
      {message.outputUnrecorded && (
        <p class="unrecorded-output">Antigravity は出力を記録しないため、TUI で確認してください</p>
      )}
    </details>
  )
}

export function TurnNotice({ message }: { message: HistoryMessage }) {
  return (
    <>
      {message.turnEndStatus === 'interrupted' && (
        <div class="turn-notice history-divider">停止しました</div>
      )}
      {message.turnEndStatus === 'failed' && (
        <div class="turn-notice">{message.failureReason ?? '応答に失敗しました'}</div>
      )}
    </>
  )
}

function AgentSender({ id }: { id: string }) {
  const state = projectsState.value
  const projects = state.status === 'ready' ? state.projects : []
  const project = projects.find((p) => p.agents.some((a) => a.id === id))
  const sender = project?.agents.find((a) => a.id === id)
  const short = shortAgentId(
    id,
    projects.flatMap((p) => p.agents),
  )
  return (
    <div class="agent-sender">
      <StrokeIcon path={agentIconPath} size={18} />
      <strong>{sender?.name ?? 'エージェント'}</strong>
      {project && <span>{project.name}</span>}
      <code>{short}</code>
    </div>
  )
}

export const MessageItem = memo(({ message }: { message: HistoryMessage }) => {
  const incoming = message.role === 'user' ? parseAgentMessage(message.content.value) : undefined
  const text =
    incoming?.body ??
    (message.role === 'user' || message.role === 'assistant' ? message.content.value : '')
  return (
    <article
      class={
        incoming
          ? 'message agent-message' + (message.queued ? ' queued-message' : '')
          : messageClass(message)
      }
    >
      {incoming && <AgentSender id={incoming.sender} />}
      {message.role === 'compaction' ? (
        <div class="turn-notice history-divider">圧縮しました</div>
      ) : message.role === 'command' || message.role === 'notification' ? (
        <CommandBody message={message} />
      ) : message.role === 'user' ? (
        <>
          {!!message.images?.length && (
            <div class="message-images">
              {message.images.map((src, index) => (
                <ImagePreview key={index} src={src} alt={`添付画像${index + 1}`} />
              ))}
            </div>
          )}
          {!!(message.files?.length || message.references?.length) && (
            <ul class="message-files">
              {message.references?.map((path) => (
                <li key={path}>
                  <ReferenceChip path={path} among={message.references!} />
                </li>
              ))}
              {message.files?.map((name, index) => (
                <li key={index} class="file-chip">
                  <StrokeIcon path={fileIconPath} size={18} />
                  <span>{name}</span>
                </li>
              ))}
            </ul>
          )}
          {text.trim() && <p>{text}</p>}
        </>
      ) : (
        <AssistantBody message={message} />
      )}
      {(message.role === 'user' || message.role === 'assistant') && (
        <div class="message-meta">
          <small>
            {message.sending
              ? '送信中'
              : message.queued
                ? '待機中'
                : message.timestampMs != null && formatClock(message.timestampMs)}
            {message.durationMs != null &&
              (message.timestampMs != null
                ? `（${Math.floor(message.durationMs / 1000)}秒）`
                : `${Math.floor(message.durationMs / 1000)}秒`)}
          </small>
          {text.trim() && <CopyButton text={text} />}
        </div>
      )}
      <TurnNotice message={message} />
    </article>
  )
})
