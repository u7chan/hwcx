import { agentHash, draftRestorations, restoredFiles, saveDraftFiles } from './projects-store'
import { readDraft, writeDraft } from './drafts'
import { openFiles } from './file-preview-store'
import { ImagePreview } from './image-preview'
import { imageTypes, maxAttachmentBytes, maxAttachments } from '../../shared/attachments'
import { useEffect, useId, useRef, useState } from 'hono/jsx'
import { InfoHint } from './info-hint'
import { permissionLabels, type Agent } from '../../shared/project'
import { isShellCommand } from '../../shared/shell-command'
import { shortTokens } from './short-tokens'
import { Spinner } from './status-icon'
import {
  cacheExpiresAt,
  contextUsage,
  modelInfo,
  compacting,
  sendMessage,
  canCompact,
} from './history-store'
import { now } from '../usage/usage-store'
import { promptCacheTtlMs } from '../../shared/prompt-cache'
import { appendQuote, requestQuote, requestedQuote } from './quote-store'
import { ReferenceChip } from './reference-chip'
import { draftReferences, draggedReference, setDraftReferences } from './references-store'
import { ProviderIcon } from './provider-icons'
import { StrokeIcon, fileIconPath, unlockIconPath } from './stroke-icon'
import { ComposerUsage } from '../usage/usage'
import './composer.css'

function ContextMeter({ provider }: { provider: Agent['provider'] }) {
  const usage = contextUsage.value
  if (!usage) return null
  const { tokens, window, compactAt, compactPercent } = usage
  const percent = Math.round(compactPercent ?? (tokens / window) * 100)
  const percentToCompaction = compactAt ? (tokens / compactAt) * 100 : percent
  const compactLinePercent = compactAt && (compactAt / window) * 100
  const [headline, headlineValue] =
    compactPercent != null
      ? ['自動圧縮のしきい値の', `${percent}%`]
      : compactAt
        ? ['圧縮まで', `約 ${shortTokens(Math.max(0, compactAt - tokens))}`]
        : ['残り', shortTokens(Math.max(0, window - tokens))]
  const color =
    percentToCompaction >= 90
      ? 'light-dark(#dc2626, #ff7070)'
      : percentToCompaction >= 70
        ? 'light-dark(#d97706, #fbbf24)'
        : 'light-dark(#3976e8, #639bff)'
  return (
    <InfoHint
      details={() => (
        <>
          <div class="context-headline">
            {headline} <strong>{headlineValue}</strong>
          </div>
          <div class="context-bar">
            <progress style={{ color }} value={percent} max={100} />
            {compactLinePercent && (
              <div class="compact-line" style={{ left: `${compactLinePercent}%` }} />
            )}
          </div>
          <table>
            <tbody>
              <tr>
                <th>
                  <i class="context-mark" style={{ background: color }} />
                  使用中
                </th>
                <td>{shortTokens(tokens)}</td>
                <td>{compactPercent == null && `${percent}%`}</td>
              </tr>
              {compactAt && compactLinePercent && (
                <tr>
                  <th>
                    <i class="context-mark compact-mark" />
                    自動圧縮
                  </th>
                  <td>約 {shortTokens(compactAt)}</td>
                  <td>{Math.round(compactLinePercent)}%</td>
                </tr>
              )}
              <tr>
                <th>
                  <i class="context-mark" />
                  {compactPercent == null ? '上限' : 'モデル上限'}
                </th>
                <td>{shortTokens(window)}</td>
                <td />
              </tr>
            </tbody>
          </table>
          {provider !== 'agy' && (
            <button
              type="button"
              class="compact-context"
              disabled={!canCompact.value}
              onClick={() => void sendMessage('/compact')}
            >
              {compacting.value ? (
                <Spinner />
              ) : (
                <StrokeIcon
                  size={16}
                  path="M3 3h18M3 21h18M12 3v7m-3-3 3 3 3-3M12 21v-7m-3 3 3-3 3 3"
                />
              )}
              コンテキストを圧縮
            </button>
          )}
        </>
      )}
    >
      {() => (
        <>
          <svg
            width="18"
            height="18"
            viewBox="0 0 20 20"
            fill="none"
            stroke-width="3"
            aria-hidden="true"
          >
            <circle cx="10" cy="10" r="8" style={{ stroke: 'light-dark(#d5ddea, #334155)' }} />
            <circle
              cx="10"
              cy="10"
              r="8"
              style={{ stroke: color }}
              pathLength="100"
              stroke-dasharray={Math.min(100, percent) + ' 100'}
              transform="rotate(-90 10 10)"
            />
            {compactLinePercent && (
              <line
                x1="10"
                y1="0"
                x2="10"
                y2="5"
                stroke-width="2"
                style={{ stroke: 'var(--color-text)' }}
                transform={`rotate(${compactLinePercent * 3.6} 10 10)`}
              />
            )}
          </svg>
          <span>{percent}%</span>
        </>
      )}
    </InfoHint>
  )
}

const minuteMs = 60_000
const cacheSoonMinutes = 5

function CachePie({ remainingPercent }: { remainingPercent: number }) {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="2" />
      <circle
        cx="12"
        cy="12"
        r="4.5"
        stroke="currentColor"
        stroke-width="9"
        pathLength="100"
        stroke-dasharray={remainingPercent + ' 100'}
        transform="rotate(-90 12 12)"
      />
    </svg>
  )
}

function CacheTimer() {
  const expiresAt = cacheExpiresAt.value
  if (expiresAt === null) return null
  const remainingMs = Math.max(0, expiresAt - now.value)
  const remainingMinutes = Math.ceil(remainingMs / minuteMs)
  const remainingPercent = Math.min(100, (remainingMs / promptCacheTtlMs) * 100)
  const tone =
    remainingMs === 0 ? 'expired' : remainingMinutes <= cacheSoonMinutes ? 'soon' : 'fresh'
  const deadline = new Date(expiresAt).toLocaleTimeString('ja-JP', {
    hour: '2-digit',
    minute: '2-digit',
  })
  return (
    <span class="cache-timer" data-tone={tone}>
      <InfoHint
        details={() => (
          <>
            {tone === 'expired' ? (
              <div class="cache-headline">キャッシュは切れています</div>
            ) : (
              <>
                <div class="cache-headline">
                  キャッシュの残り <strong>{remainingMinutes}分</strong>
                </div>
                <progress value={remainingPercent} max={100} />
              </>
            )}
            <div class="cache-deadline">
              <span>期限</span>
              <span>{deadline}</span>
            </div>
            <p>
              {tone === 'expired'
                ? '次の送信でキャッシュを作り直します。'
                : '期限内に送ると読み込みが安くなり、期限が 1 時間延びます。モデルやエフォートの変更、圧縮で切れます。'}
            </p>
          </>
        )}
      >
        {() => (
          <>
            <CachePie remainingPercent={remainingPercent} />
            {tone === 'expired' ? '切れ' : remainingMinutes + 'm'}
          </>
        )}
      </InfoHint>
    </span>
  )
}

function ModelInfo({ agent }: { agent: Agent }) {
  const info = modelInfo.value
  const forcedBypass = agent.provider === 'agy' && agent.permissionMode === 'bypass'
  const mode = forcedBypass ? 'bypass' : (info?.permissionMode ?? agent.permissionMode)
  return (
    <div class="model-info">
      {info ? (
        <InfoHint key={info.id} copyValue={info.id}>
          {() => (
            <>
              <ProviderIcon id={agent.provider} />
              <span class="model-name">{info.model}</span>
              {info.effort && (
                <span class="effort" data-effort={info.effort.toLowerCase()}>
                  {info.effort}
                </span>
              )}
            </>
          )}
        </InfoHint>
      ) : (
        <span>
          <ProviderIcon id={agent.provider} />
          <span class="model-name">{agent.name}</span>
        </span>
      )}
      <CacheTimer />
      {mode && (
        <span class="permission-mode" data-permission-mode={mode}>
          <InfoHint details={() => <span>権限の変更は TUI で行います。</span>}>
            {() => (
              <>
                {mode === 'bypass' && <StrokeIcon size={16} path={unlockIconPath} />}
                {permissionLabels[mode]}
                <StrokeIcon size={14} path="m6 9 6 6 6-6" />
              </>
            )}
          </InfoHint>
        </span>
      )}
    </div>
  )
}

type Attachment = { id: number; file: File; url?: string; removing?: boolean }

let nextAttachmentId = 0

const paperclipPath =
  'm21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48'

function clipboardFiles(data: DataTransfer) {
  const files = Array.from(data.files)
  if (files.length) return files
  return Array.from(data.items).flatMap((item) => {
    const file = item.kind === 'file' ? item.getAsFile() : null
    return file ? [file] : []
  })
}

function acceptFiles(files: File[], room: number) {
  const accepted: File[] = []
  let warning = ''
  for (const file of files) {
    if (accepted.length >= room) {
      warning = `ファイルは最大${maxAttachments}個までです`
      break
    }
    if (!file.size || file.size > maxAttachmentBytes) {
      warning = `空でない${maxAttachmentBytes / 1024 / 1024}MB以下のファイルを添付してください`
      continue
    }
    accepted.push(file)
  }
  return { accepted, warning }
}

function usesTouchKeyboard() {
  return matchMedia('(pointer: coarse)').matches
}

function bounceHeight(form: HTMLFormElement, resize: () => void) {
  const from = form.offsetHeight
  resize()
  requestAnimationFrame(() => {
    form.getAnimations().forEach((animation) => animation.cancel())
    const to = form.offsetHeight
    if (!from || !to || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const marginTop = parseFloat(getComputedStyle(form).marginTop)
    const overshoot = Math.sign(to - from) * 12
    const frame = (height: number, offset: number) => ({
      height: `${height}px`,
      marginTop: `${marginTop + to - height}px`,
      zIndex: 1,
      offset,
      easing: 'ease-out',
    })
    form.animate(
      [frame(from, 0), frame(to + overshoot, 0.55), frame(to - overshoot / 3, 0.8), frame(to, 1)],
      { duration: 340 },
    )
  })
}

async function shrinkAway(element: HTMLElement) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
  await element
    .animate(
      [
        { transform: 'scale(1)', opacity: 1 },
        { transform: 'scale(.55)', opacity: 0 },
      ],
      { duration: 170, easing: 'ease-in', fill: 'forwards' },
    )
    .finished.catch(() => {})
}

type Props = {
  agent: Agent & { projectId: string }
  hidden: boolean
  busy: boolean
  stop?: () => void
  stopping: boolean
  disabled: boolean
  submit: (text: string, files: File[], references: string[]) => boolean | Promise<boolean>
}

export function Composer(props: Props) {
  const draft = restoredFiles.value
  const hash = agentHash(props.agent.projectId, props.agent.id)
  if (draft?.hash !== hash) return null
  return (
    <>
      <MessageForm
        key={draftRestorations.value}
        {...props}
        hash={hash}
        files={draft.files}
        error={draft.error}
      />
      {!props.hidden && <ModelInfo key={hash} agent={props.agent} />}
    </>
  )
}

function MessageForm({
  agent,
  hidden,
  busy,
  disabled,
  stop,
  stopping,
  submit,
  hash,
  files,
  error,
}: Props & { hash: string; files: File[]; error?: string }) {
  const input = useRef<HTMLTextAreaElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const attachMenu = useRef<HTMLDivElement>(null)
  const attachMenuId = useId()
  const [expanded, setExpanded] = useState(false)
  const [initialDraft] = useState(() => readDraft(agent.projectId, agent.id))
  const [initialShellMode] = useState(() => isShellCommand(agent.provider, initialDraft))
  const initialText = initialShellMode ? initialDraft.slice(1) : initialDraft
  const [shellMode, setShellMode] = useState(initialShellMode)
  const [empty, setEmpty] = useState(!initialText.trim())
  const urls = useRef(new Set<string>())
  function toAttachment(file: File): Attachment {
    const id = nextAttachmentId++
    if (!imageTypes.includes(file.type)) return { id, file }
    const url = URL.createObjectURL(file)
    urls.current.add(url)
    return { id, file, url }
  }
  const [attachments, setAttachments] = useState<Attachment[]>(() => files.map(toAttachment))
  const [notice, setNotice] = useState(error ?? '')
  function persist(list: Attachment[]) {
    void saveDraftFiles(
      hash,
      list.map((item) => item.file),
    ).catch(() => setNotice('添付ファイルの下書きを保存できませんでした'))
  }
  useEffect(
    () => () => {
      for (const url of urls.current) URL.revokeObjectURL(url)
    },
    [],
  )
  function release(attachment: Attachment) {
    if (!attachment.url) return
    URL.revokeObjectURL(attachment.url)
    urls.current.delete(attachment.url)
  }
  const references = draftReferences(agent.projectId, agent.id)
  const shownReferences = useRef(references.length)
  useEffect(() => {
    if (references.length > shownReferences.current) focusInput()
    shownReferences.current = references.length
  }, [references.length])
  const hasFiles = attachments.length > 0 || references.length > 0
  function focusInput() {
    if (!usesTouchKeyboard()) input.current?.focus({ preventScroll: true })
  }
  function addFiles(added: File[]) {
    focusInput()
    const { accepted, warning } = acceptFiles(added, maxAttachments - attachments.length)
    setNotice(warning)
    if (!accepted.length) return
    const next = [...attachments, ...accepted.map(toAttachment)]
    setAttachments(next)
    persist(next)
  }
  async function removeReference(path: string, element: HTMLElement) {
    await shrinkAway(element)
    setDraftReferences(
      agent.projectId,
      agent.id,
      draftReferences(agent.projectId, agent.id).filter((item) => item !== path),
    )
  }
  async function remove(attachment: Attachment, element: HTMLElement) {
    setNotice('')
    persist(attachments.filter((item) => item.id !== attachment.id && !item.removing))
    setAttachments((list) =>
      list.map((item) => (item.id === attachment.id ? { ...item, removing: true } : item)),
    )
    await shrinkAway(element)
    setAttachments((list) => list.filter((item) => item.id !== attachment.id))
    release(attachment)
  }
  const removing = attachments.some((attachment) => attachment.removing)
  const canAttach = !busy && !removing && !shellMode && attachments.length < maxAttachments
  const [draggingFiles, setDraggingFiles] = useState(false)
  function applyInput(field: HTMLTextAreaElement, composing: boolean) {
    const entersShellMode = !shellMode && !composing && isShellCommand(agent.provider, field.value)
    if (entersShellMode) {
      const caret = field.selectionStart - 1
      field.value = field.value.slice(1)
      field.setSelectionRange(caret, caret)
      setShellMode(true)
    }
    setEmpty(!field.value.trim())
    writeDraft(agent.projectId, agent.id, (shellMode || entersShellMode ? '!' : '') + field.value)
  }
  function leaveShellMode() {
    setShellMode(false)
    writeDraft(agent.projectId, agent.id, input.current?.value ?? '')
  }
  const quote = requestedQuote.value
  useEffect(() => {
    const field = input.current
    if (!quote || !field) return
    requestQuote(null)
    field.value = appendQuote(field.value, quote)
    setEmpty(false)
    leaveShellMode()
    field.focus({ preventScroll: true })
    field.setSelectionRange(field.value.length, field.value.length)
    field.scrollTop = field.scrollHeight
  }, [quote])

  return (
    <form
      hidden={hidden}
      class={expanded ? 'composer expanded' : 'composer'}
      data-dragging-files={String(draggingFiles || !!draggedReference.value)}
      data-shell-mode={String(shellMode)}
      onDragOver={(event: DragEvent) => {
        if (busy || removing || !event.dataTransfer?.types.includes('Files')) return
        event.preventDefault()
        setDraggingFiles(true)
      }}
      onDragLeave={(event: DragEvent) => {
        const form = event.currentTarget as HTMLFormElement
        if (!form.contains(event.relatedTarget as Node | null)) setDraggingFiles(false)
      }}
      onDrop={(event: DragEvent) => {
        setDraggingFiles(false)
        if (busy || removing || !event.dataTransfer?.files.length) return
        event.preventDefault()
        addFiles(Array.from(event.dataTransfer.files))
      }}
      onSubmit={async (event) => {
        event.preventDefault()
        const field = input.current
        if (!field || disabled || removing || (!field.value.trim() && !hasFiles)) return
        const typed = field.value
        const text = (shellMode ? '!' : '') + typed
        field.value = ''
        setShellMode(false)
        const sent = await submit(
          text,
          attachments.map((attachment) => attachment.file),
          references,
        )
        if (!sent) {
          field.value = typed
          setShellMode(shellMode)
        } else {
          attachments.forEach(release)
          setAttachments([])
          setNotice('')
          if (attachments.length) persist([])
          if (references.length) setDraftReferences(agent.projectId, agent.id, [])
          if (readDraft(agent.projectId, agent.id) === text)
            writeDraft(agent.projectId, agent.id, '')
          setEmpty(true)
          if (expanded && field.form) bounceHeight(field.form, () => setExpanded(false))
        }
      }}
    >
      <div class="attachments" hidden={!hasFiles && !notice}>
        {references.map((path) => (
          <div class="attachment file" key={path}>
            <ReferenceChip path={path} among={references} />
            <button
              type="button"
              class="remove-attachment"
              disabled={busy}
              onPointerDown={(event) => event.preventDefault()}
              onClick={(event) =>
                removeReference(path, (event.currentTarget as HTMLButtonElement).parentElement!)
              }
            >
              ×
            </button>
          </div>
        ))}
        {attachments.map((attachment, index) => (
          <div class={attachment.url ? 'attachment' : 'attachment file'} key={attachment.id}>
            {attachment.url ? (
              <ImagePreview
                src={attachment.url}
                alt={`添付画像${index + 1}`}
                disabled={busy || attachment.removing}
              />
            ) : (
              <span class="file-chip">
                <StrokeIcon path={fileIconPath} size={18} />
                <span>{attachment.file.name}</span>
              </span>
            )}
            <button
              type="button"
              class="remove-attachment"
              disabled={busy || attachment.removing}
              onPointerDown={(event) => event.preventDefault()}
              onClick={(event) =>
                remove(attachment, (event.currentTarget as HTMLButtonElement).parentElement!)
              }
            >
              ×
            </button>
          </div>
        ))}
        {notice && <small role="alert">{notice}</small>}
      </div>
      <textarea
        ref={input}
        name="text"
        value={initialText}
        rows={1}
        readOnly={busy}
        placeholder={shellMode ? 'コマンドを入力' : 'メッセージを入力'}
        autocapitalize={shellMode ? 'none' : 'sentences'}
        spellcheck={!shellMode}
        onPaste={(event) => {
          if (busy || removing || !event.clipboardData) return
          const pasted = clipboardFiles(event.clipboardData)
          if (!pasted.length) return
          event.preventDefault()
          addFiles(pasted)
        }}
        onInput={(event) => {
          applyInput(event.currentTarget as HTMLTextAreaElement, (event as InputEvent).isComposing)
        }}
        onCompositionEnd={(event) => applyInput(event.currentTarget as HTMLTextAreaElement, false)}
        onKeyDown={(event) => {
          const field = event.currentTarget as HTMLTextAreaElement
          if (
            shellMode &&
            event.key === 'Backspace' &&
            !event.isComposing &&
            field.selectionEnd === 0
          ) {
            event.preventDefault()
            leaveShellMode()
            return
          }
          if (
            event.key !== 'Enter' ||
            event.shiftKey ||
            event.isComposing ||
            event.keyCode === 229 ||
            usesTouchKeyboard()
          )
            return
          event.preventDefault()
          if (!event.repeat) input.current?.form?.requestSubmit()
        }}
      />
      <button
        type="button"
        class="expand"
        aria-expanded={expanded}
        onPointerDown={(event) => event.preventDefault()}
        onClick={(event) => {
          const { form } = event.currentTarget as HTMLButtonElement
          if (form) bounceHeight(form, () => setExpanded(!expanded))
          input.current?.focus({ preventScroll: true })
        }}
      >
        <StrokeIcon
          size={18}
          strokeWidth={2.2}
          path={
            expanded
              ? 'M21 3l-7 7m0-6v6h6M3 21l7-7m-6 0h6v6'
              : 'M14 10l7-7m-6 0h6v6M10 14l-7 7m0-6v6h6'
          }
        />
      </button>
      <button
        type="button"
        class="attach"
        popovertarget={attachMenuId}
        disabled={!canAttach}
        onClick={(event) => {
          const rect = (event.currentTarget as HTMLButtonElement).getBoundingClientRect()
          if (!attachMenu.current) return
          attachMenu.current.style.left = rect.left + 'px'
          attachMenu.current.style.bottom = innerHeight - rect.top + 6 + 'px'
        }}
      >
        <StrokeIcon size={22} strokeWidth={2.2} path="M12 5v14M5 12h14" />
      </button>
      <button type="button" class="browse-files" title="ファイルを見る" onClick={openFiles}>
        <StrokeIcon
          size={21}
          strokeWidth={2}
          path="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"
        />
      </button>
      <div id={attachMenuId} class="attach-menu" popover="auto" ref={attachMenu}>
        <button
          type="button"
          onClick={() => {
            attachMenu.current?.hidePopover()
            focusInput()
            fileInput.current?.click()
          }}
        >
          <StrokeIcon path={paperclipPath} size={20} />
          ファイルをアップロード
        </button>
      </div>
      <input
        ref={fileInput}
        type="file"
        multiple
        hidden
        onChange={(event) => {
          const picker = event.currentTarget as HTMLInputElement
          addFiles(Array.from(picker.files ?? []))
          picker.value = ''
        }}
      />
      <div class="context-meter">
        {shellMode ? (
          <button
            type="button"
            class="shell-mode"
            onPointerDown={(event) => event.preventDefault()}
            onClick={leaveShellMode}
          >
            <span>シェル</span>
          </button>
        ) : (
          <ComposerUsage provider={agent.provider} />
        )}
        <ContextMeter provider={agent.provider} />
      </div>
      {stop && empty && !hasFiles ? (
        <button key="stop" type="button" class="send" disabled={stopping} onClick={stop}>
          <svg width="14" height="14" aria-hidden="true">
            <rect width="14" height="14" rx="2" fill="currentColor" />
          </svg>
        </button>
      ) : (
        <button
          key="send"
          type="submit"
          class="send"
          disabled={disabled || removing || (empty && !hasFiles)}
        >
          <StrokeIcon size={24} strokeWidth={2.4} path="M12 21V3m-7 7 7-7 7 7" />
        </button>
      )}
    </form>
  )
}
