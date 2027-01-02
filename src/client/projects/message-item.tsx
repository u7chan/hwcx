import { toggleDetails } from './toggle-details'
import { shortAgentId, type Exchange } from '../../shared/messaging'
import { agentHash } from '../../shared/project'
import { projectsState, selectedWorktreePath } from './projects-store'
import { useLayoutEffect, useRef, useState } from 'hono/jsx'
import { flushSync, memo } from 'hono/jsx/dom'
import { formatClock } from './clock'
import { splitCommandNames } from './command-names'
import { CopyButton } from './copy-button'
import { formatElapsed } from './elapsed'
import { FileLinks, messageFileLink } from './file-links'
import { openCommitPreview } from './file-preview-store'
import type { HistoryMessage } from './history-store'
import { loadOutput, setCommandOpen, type LoadState } from './output-store'
import { ImagePreview } from './image-preview'
import { splitLeadingDirectory } from './leading-directory'
import { previewPorts } from '../ports/ports-store'
import { messagePreviewUrl } from '../ports/preview-url'
import { Markdown } from './markdown'
import { ReferenceChip } from './reference-chip'
import { agentPage, linkAgentIds } from './agent-id-link'
import { Spinner } from './status-icon'
import { StrokeIcon, fileIconPath, folderIconPath } from './stroke-icon'
import './message-item.css'

function UserText({ text }: { text: string }) {
  const body = useRef<HTMLSpanElement>(null)
  const [long, setLong] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const lines = 6
  useLayoutEffect(() => {
    const element = body.current
    if (!element) return
    const measure = () => {
      const lineHeight = parseFloat(getComputedStyle(element).lineHeight)
      setLong(element.scrollHeight > Math.ceil(lines * lineHeight))
    }
    queueMicrotask(measure)
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [text])

  return (
    <p>
      <span class="user-text" ref={body} style={{ maxHeight: expanded ? 'none' : `${lines}lh` }}>
        {linkAgentIds(text)}
      </span>
      {long && (
        <button
          type="button"
          class="user-text-toggle"
          aria-expanded={String(expanded)}
          onClick={() => {
            flushSync(() => setExpanded(!expanded))
            if (expanded) body.current?.parentElement?.scrollIntoView({ block: 'nearest' })
          }}
        >
          {expanded ? '折りたたむ' : '全文を表示'}
          <StrokeIcon path={expanded ? 'm6 15 6-6 6 6' : 'm6 9 6 6 6-6'} size={16} />
        </button>
      )}
    </p>
  )
}

function messageWebLink(href: string) {
  const url = URL.parse(href)
  if (!url || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return
  return messagePreviewUrl(url, previewPorts.value, location.hostname)
}

function AssistantBody({ message, workspacePath = selectedWorktreePath.value }: MessageProps) {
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
        localLink={(href, label) => messageFileLink(href, label, workspacePath)}
        webLink={messageWebLink}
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

type MessageProps = { message: HistoryMessage; workspacePath?: string }

function shellCommandParts(message: HistoryMessage, workspacePath: string) {
  const command = message.content.value
  if (message.ranBy !== 'agent') return { command }
  return splitLeadingDirectory(command, workspacePath)
}

function CommandOutput({ message, output }: MessageProps & { output: LoadState }) {
  if (output.status === 'loaded') return <pre>{output.text}</pre>
  if (output.status === 'failed')
    return (
      <div class="output-notice" role="alert">
        出力を取得できませんでした
        <button type="button" onClick={() => void loadOutput(message)}>
          再試行
        </button>
      </div>
    )
  return (
    <div class="output-notice" role="status">
      {output.status === 'loading' && <Spinner size={14} />}
      出力を読み込み中…
    </div>
  )
}

function CommandBody({ message, workspacePath = selectedWorktreePath.value }: MessageProps) {
  const isShellCommand = message.role === 'command' && !message.slashCommand && !message.mcpTool
  const { command, directory } = isShellCommand
    ? shellCommandParts(message, workspacePath)
    : { command: message.content.value }
  return (
    <details
      data-failed={message.commandFailed || message.taskStatus === 'failed' || undefined}
      onToggle={(event: Event) =>
        setCommandOpen(message, (event.currentTarget as HTMLDetailsElement).open)
      }
    >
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
          {message.outputStatus === 'running' ? (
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
            {isShellCommand
              ? splitCommandNames(command).map(({ text, isName }) =>
                  isName ? <span class="command-name">{text}</span> : text,
                )
              : command}
          </span>
        </span>
        {!!message.exitCode && (
          <small class="command-meta exit-code">exit {message.exitCode}</small>
        )}
        {message.durationMs != null && message.durationMs >= longCommandMs && (
          <small class="command-meta">{formatElapsed(message.durationMs)}</small>
        )}
      </summary>
      {directory && (
        <div class="command-directory">
          <StrokeIcon path={folderIconPath} size={14} />
          <span>{directory}</span>
        </div>
      )}
      {message.output && <CommandOutput message={message} output={message.output.value} />}
      {message.outputStatus === 'unrecorded' && (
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
  const awaitingResponse = kind === 'request' && direction === 'to' && !paired && !message.queued
  const state = projectsState.value
  const projects = state.status === 'ready' ? state.projects : []
  const project = projects.find((p) => p.agents.some((a) => a.id === id))
  const sender = project?.agents.find((a) => a.id === id)
  const short = shortAgentId(id)
  return (
    <article
      class={'message agent-message' + (message.queued ? ' queued-message' : '')}
      data-item-id={message.id}
      data-direction={direction}
      data-awaiting-response={awaitingResponse || undefined}
    >
      <details>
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
      <TurnNotice message={message} />
    </article>
  )
}

export const MessageItem = memo(({ message, workspacePath }: MessageProps) => {
  if (message.exchange) return <ExchangeCard message={message} exchange={message.exchange} />
  const text = message.content.value
  return (
    <article class={messageClass(message)} data-item-id={message.id}>
      {message.role === 'compaction' ? (
        <div class="turn-notice history-divider">圧縮しました</div>
      ) : message.role === 'command' || message.role === 'notification' ? (
        <CommandBody message={message} workspacePath={workspacePath} />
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
          {text.trim() && <UserText text={text} />}
        </>
      ) : (
        <AssistantBody message={message} workspacePath={workspacePath} />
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
