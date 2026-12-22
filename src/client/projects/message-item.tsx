import { toggleDetails } from './toggle-details'
import { shortAgentId, type Exchange } from '../../shared/messaging'
import { agentHash } from '../../shared/project'
import { projectsState } from './projects-store'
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
import { agentPage, linkAgentIds } from './agent-id-link'
import { Spinner } from './status-icon'
import { StrokeIcon, fileIconPath } from './stroke-icon'
import './message-item.css'

function AssistantBody({ message }: { message: HistoryMessage }) {
  return (
    <>
      <Markdown
        text={message.content.value}
        reveal={message.reveal}
        images={message.images}
        inlineImages={message.inlineImages}
        commits={message.commits}
        openCommit={(hash) => void openCommitPreview(hash)}
        agentPage={agentPage}
      />
      {!!message.links?.length && <FileLinks links={message.links} />}
    </>
  )
}

function messageClass(message: HistoryMessage) {
  if (message.role === 'user')
    return message.queued
      ? 'message user-message queued-message'
      : message.sending
        ? 'message user-message sending-message'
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

type MessageProps = { message: HistoryMessage; inProgress?: boolean }

function CommandBody({ message, inProgress }: MessageProps) {
  const awaitingResult = inProgress && message.ranBy === 'agent' && message.output === undefined
  return (
    <details data-failed={message.commandFailed || message.taskStatus === 'failed' || undefined}>
      <summary
        onClick={(event) => {
          const selection = window.getSelection()
          if (
            event.detail &&
            event.currentTarget instanceof HTMLElement &&
            selection &&
            !selection.isCollapsed &&
            selection.containsNode(event.currentTarget, true)
          ) {
            event.preventDefault()
            return
          }
          toggleDetails(event)
        }}
      >
        <span class="command-text">
          {awaitingResult ? (
            <Spinner size={14} />
          ) : (
            <StrokeIcon path="m9 6 6 6-6 6" size={14} strokeWidth={2.2} />
          )}
          {message.description && <span class="command-description">{message.description}</span>}
          <span class="command-line">
            {message.role === 'notification' ? (
              <span class="task-status">
                {taskStatusLabels[message.taskStatus ?? ''] ?? 'タスク通知'}
              </span>
            ) : message.mcpTool ? (
              <>
                <span class="task-status">MCP</span>
                {message.mcpTool.server} /{' '}
                <span class="command-name">{message.mcpTool.name}</span>{' '}
              </>
            ) : (
              !message.slashCommand && '$ '
            )}
            {message.role === 'command' && !message.slashCommand && !message.mcpTool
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

const exchangeLabels = { request: '依頼', response: '応答', notify: '通知' }

function ExchangeCard({ message, exchange }: { message: HistoryMessage; exchange: Exchange }) {
  const { peer: id, direction, kind, paired } = exchange
  const text = message.content.value
  const pairKind = kind === 'request' ? 'response' : 'request'
  const pairLabel = kind === 'response' ? '依頼へ' : '応答へ'
  const awaitingResponse = kind === 'request' && direction === 'to' && !paired && !message.queued
  const state = projectsState.value
  const projects = state.status === 'ready' ? state.projects : []
  const project = projects.find((p) => p.agents.some((a) => a.id === id))
  const sender = project?.agents.find((a) => a.id === id)
  const short = shortAgentId(id)
  function jump() {
    const target = document.getElementById('exchange-' + pairKind + '-' + exchange.id)
    if (!(target instanceof HTMLDetailsElement)) return
    target.open = true
    target.scrollIntoView({ block: 'center' })
    target.querySelector('summary')?.focus({ preventScroll: true })
  }
  return (
    <article
      class={'message agent-message' + (message.queued ? ' queued-message' : '')}
      data-direction={direction}
      data-awaiting-response={awaitingResponse || undefined}
    >
      <details id={exchange.id ? 'exchange-' + kind + '-' + exchange.id : undefined}>
        <summary onClick={toggleDetails}>
          <span class="agent-sender">
            <StrokeIcon path="m9 6 6 6-6 6" size={16} />
            {direction === 'from' ? 'From' : 'To'}
            <strong>{sender?.name ?? 'エージェント'}</strong>
            {project && <span>{project.name}</span>}
          </span>
          <span class="exchange-kind">
            {exchangeLabels[kind]}
            {kind === 'request' && !paired && (
              <span>{direction === 'to' ? '応答待ち' : '未応答'}</span>
            )}
            {message.queued && <span>待機中</span>}
          </span>
          <span class="exchange-preview">{text}</span>
        </summary>
        <div class="exchange-body">
          <p>{text}</p>
          <div class="message-meta">
            {message.timestampMs != null && <small>{formatClock(message.timestampMs)}</small>}
            <CopyButton text={text} />
          </div>
        </div>
      </details>
      {project ? (
        <a class="exchange-peer" href={agentHash(project.id, id)}>
          {short}
          <StrokeIcon path="M5 15 15 5M5 5h10v10" size={14} />
        </a>
      ) : (
        <code class="exchange-peer">{short}</code>
      )}
      {paired && (
        <button type="button" class="exchange-pair" onClick={jump}>
          {pairLabel}
          <StrokeIcon
            path={kind === 'request' ? 'M12 4v16m-6-6 6 6 6-6' : 'M12 20V4m-6 6 6-6 6 6'}
            size={14}
          />
        </button>
      )}
      <TurnNotice message={message} />
    </article>
  )
}

export const MessageItem = memo(({ message, inProgress }: MessageProps) => {
  if (message.exchange)
    return (
      <ExchangeCard
        key={message.exchange.id ?? message.content.value}
        message={message}
        exchange={message.exchange}
      />
    )
  const text = message.content.value
  return (
    <article class={messageClass(message)}>
      {message.role === 'compaction' ? (
        <div class="turn-notice history-divider">圧縮しました</div>
      ) : message.role === 'command' || message.role === 'notification' ? (
        <CommandBody message={message} inProgress={inProgress} />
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
          {text.trim() && <p>{linkAgentIds(text)}</p>}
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
