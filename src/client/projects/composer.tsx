import {
  draftRestorations,
  finishSubmittingDraft,
  isSubmittingDraft,
  reloadDraft,
  replaceDraftText,
  restoredFiles,
  startSubmittingDraft,
} from './drafts-store'
import { readDraft, writeDraft } from './drafts'
import { openAgentFiles } from './file-preview-store'
import { AttachmentList, useAttachments } from './composer-attachments'
import { draggedReference } from './references-store'
import { useEffect, useId, useRef, useState } from 'hono/jsx'
import { agentHash, type Agent } from '../../shared/project'
import { isShellCommand } from '../../shared/shell-command'
import { ContextMeter } from './context-meter'
import { currentThread, scheduledMessage } from './history-store'
import { ModelInfo } from './model-info'
import { now } from '../now-store'
import { appendPrompt, requestPrompt, requestedPrompt } from './favorite-prompts-store'
import { appendQuote, requestQuote, requestedQuote } from './quote-store'
import { SlashMenu, useSlashMenu } from './slash-menu'
import { StrokeIcon, boxIconPath, clockIconPath } from './stroke-icon'
import { ComposerUsage } from '../usage/usage'
import { ToggleSwitch } from '../toggle-switch'
import { formatClock, formatScheduledDay } from './clock'
import {
  fiveHourResetAtMs,
  scheduleAfterReset,
  scheduleDueAtMs,
  scheduleMessage,
  schedulingOn,
  setScheduleTime,
  setSchedulingOn,
} from './scheduled-store'
import { AddAgentDialog } from './add-agent'
import { IsolatedRequestDialog } from './isolated-request'
import { openIsolatedRequest as prepareIsolatedRequest } from './isolated-request-store'
import { agentIconPath, projectsState, startAgent } from './projects-store'
import { showDialog } from '../dialog'
import { loadDelegationPrompts } from '../settings/delegation-prompts-store'
import { isolationEnabled, loadIsolation } from '../settings/isolation-store'
import { loadRemoteMcpServers } from '../settings/remote-mcp-store'
import './composer.css'

function ScheduleTime() {
  const dueAtMs = scheduleDueAtMs.value
  const resetAtMs = fiveHourResetAtMs.value
  return (
    <div class="schedule-time">
      <input
        type="time"
        value={formatClock(dueAtMs)}
        onInput={(event) => setScheduleTime((event.currentTarget as HTMLInputElement).value)}
      />
      <span class="schedule-day">{formatScheduledDay(dueAtMs, now.value)}</span>
      {resetAtMs && (
        <button type="button" class="schedule-after-reset" onClick={scheduleAfterReset}>
          リセット + 5分
        </button>
      )}
    </div>
  )
}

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

function BrowseFiles() {
  return (
    <button type="button" class="browse-files" onClick={openAgentFiles}>
      <StrokeIcon
        size={21}
        strokeWidth={2}
        path="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"
      />
    </button>
  )
}

type Props = {
  agent: Agent & { projectId: string }
  showPaused: boolean
  hidden: boolean
  busy: boolean
  stop?: () => void
  stopping: boolean
  disabled: boolean
  submit: (text: string, files: File[], references: string[]) => boolean | Promise<boolean>
}

export function Composer(props: Props) {
  const delegationDialog = useRef<HTMLDialogElement>(null)
  const [delegating, setDelegating] = useState(false)
  const movedText = useRef<{ original: string; edited: string } | null>(null)
  const isolatedRequestDialog = useRef<HTMLDialogElement>(null)
  const [requestingIsolated, setRequestingIsolated] = useState(false)
  const projects = projectsState.value
  const project =
    projects.status === 'ready' && projects.projects.find(({ id }) => id === props.agent.projectId)
  const draft = restoredFiles.value
  const hash = agentHash(props.agent.projectId, props.agent.id)
  if (draft?.hash !== hash) return null
  function settleMovedText() {
    const moved = movedText.current
    movedText.current = null
    if (moved && moved.edited !== moved.original)
      void replaceDraftText(props.agent.projectId, props.agent.id, moved.original, moved.edited)
  }
  function editMovedText(edited: string) {
    if (movedText.current) movedText.current.edited = edited
  }
  function openIsolatedRequest() {
    const { id, projectId, worktreeId } = props.agent
    setRequestingIsolated(true)
    void loadIsolation()
    void prepareIsolatedRequest(id, projectId + '/' + worktreeId)
    showDialog(isolatedRequestDialog.current)
  }
  return (
    <>
      {props.showPaused && (
        <div class="live-status stopped-status" role="status">
          <span class="agent-status" data-status="stopped">
            停止中
          </span>
          <BrowseFiles />
          {!props.agent.isolation && isolationEnabled.value && (
            <button class="create-isolated" type="button" onClick={openIsolatedRequest}>
              <StrokeIcon path={boxIconPath} size={18} />
              隔離環境を作成
            </button>
          )}
          <button
            type="button"
            class="resume-agent"
            onClick={() => void startAgent(props.agent.id)}
          >
            <StrokeIcon path="M6 4l14 8-14 8V4Z" size={16} />
            起動
          </button>
        </div>
      )}
      <MessageForm
        key={draftRestorations.value}
        {...props}
        hash={hash}
        files={draft.files}
        error={draft.error}
        openDelegation={(text) => {
          movedText.current = text === undefined ? null : { original: text, edited: text }
          setDelegating(true)
          void loadRemoteMcpServers()
          void loadDelegationPrompts()
          showDialog(delegationDialog.current)
        }}
        openIsolatedRequest={openIsolatedRequest}
      />
      <IsolatedRequestDialog
        dialogRef={isolatedRequestDialog}
        source={props.agent}
        open={requestingIsolated}
        onClose={() => setRequestingIsolated(false)}
      />
      {project && (
        <AddAgentDialog
          dialogRef={delegationDialog}
          project={project}
          delegationSource={props.agent}
          initialSourceMessage={movedText.current?.original}
          onSourceMessageChange={editMovedText}
          onDelegated={() => {
            editMovedText('')
            settleMovedText()
          }}
          open={delegating}
          onClose={() => {
            setDelegating(false)
            settleMovedText()
          }}
        />
      )}
      {!props.hidden && <ModelInfo key={hash} agent={props.agent} />}
    </>
  )
}

function MessageForm({
  agent,
  hidden,
  busy: conversationBusy,
  disabled: sendDisabled,
  stop,
  stopping,
  submit,
  hash,
  files,
  error,
  openDelegation,
  openIsolatedRequest,
}: Props & {
  hash: string
  files: File[]
  error?: string
  openDelegation: (text: string | undefined) => void
  openIsolatedRequest: () => void
}) {
  const input = useRef<HTMLTextAreaElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const attachMenu = useRef<HTMLDivElement>(null)
  const attachMenuId = useId()
  const [expanded, setExpanded] = useState(false)
  const [submittedElsewhere] = useState(() => isSubmittingDraft(hash))
  const busy = conversationBusy || submittedElsewhere
  const mounted = useRef(true)
  useEffect(
    () => () => {
      mounted.current = false
    },
    [],
  )
  const [initialDraft] = useState(() =>
    submittedElsewhere ? '' : readDraft(agent.projectId, agent.id),
  )
  const [initialShellMode] = useState(() => isShellCommand(agent.provider, initialDraft))
  const initialText = initialShellMode ? initialDraft.slice(1) : initialDraft
  const [shellMode, setShellMode] = useState(initialShellMode)
  const [empty, setEmpty] = useState(!initialText.trim())
  function focusInput() {
    if (!usesTouchKeyboard()) input.current?.focus({ preventScroll: true })
  }

  const draft = useAttachments(agent, hash, files, error, focusInput)
  const { attachments, references, hasFiles, limitWarning, removing, addFiles } = draft
  const canAttach = !busy && !removing && !shellMode && draft.canAdd
  const canSchedule = !shellMode && !hasFiles && !scheduledMessage.value && !!currentThread.value
  const scheduling = schedulingOn.value && canSchedule
  const [draggingFiles, setDraggingFiles] = useState(false)
  const [submitting, setSubmitting] = useState(submittedElsewhere)
  const [attachmentsHidden, setAttachmentsHidden] = useState(submittedElsewhere)
  const disabled = sendDisabled || submitting
  const slashMenu = useSlashMenu(agent.id, (field) => applyInput(field, false))
  const offersSlashItems = !busy && !shellMode
  function followSlashCommand(event: Event) {
    if (offersSlashItems) slashMenu.follow(event.currentTarget as HTMLTextAreaElement)
  }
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
  const prompt = requestedPrompt.value
  useEffect(() => {
    const field = input.current
    if (!prompt || !field) return
    requestPrompt(null)
    const sendsToShell = shellMode || isShellCommand(agent.provider, field.value)
    const plainDraft = sendsToShell ? field.value.replace(/^[\s!]+/, '') : field.value
    const text = appendPrompt(plainDraft, prompt)
    const startsShellMode = isShellCommand(agent.provider, text)
    field.value = startsShellMode ? text.slice(1) : text
    setShellMode(startsShellMode)
    setEmpty(!field.value.trim())
    writeDraft(agent.projectId, agent.id, text)
    focusInput()
    field.setSelectionRange(field.value.length, field.value.length)
    field.scrollTop = field.scrollHeight
  }, [prompt])

  return (
    <form
      hidden={hidden}
      class={expanded ? 'composer expanded' : 'composer'}
      data-dragging-files={String(draggingFiles || !!draggedReference.value)}
      data-shell-mode={String(shellMode)}
      onDragOver={(event: DragEvent) => {
        if (busy || removing || !event.dataTransfer?.types.includes('Files')) return
        event.preventDefault()
        if (shellMode) {
          event.dataTransfer.dropEffect = 'none'
          return
        }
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
        if (shellMode) return
        addFiles(Array.from(event.dataTransfer.files))
      }}
      onSubmit={async (event) => {
        event.preventDefault()
        const field = input.current
        if (!field || disabled || limitWarning || removing || (!field.value.trim() && !hasFiles))
          return
        const typed = field.value
        const text = (shellMode ? '!' : '') + typed
        field.value = ''
        slashMenu.close()
        setShellMode(false)
        setSubmitting(true)
        setAttachmentsHidden(hasFiles)
        startSubmittingDraft(hash)
        const sent = scheduling
          ? await scheduleMessage(text)
          : await submit(
              text,
              attachments.map((attachment) => attachment.file),
              references,
            )
        setSubmitting(false)
        setAttachmentsHidden(false)
        if (!sent) {
          field.value = typed
          setShellMode(shellMode)
          const storedDraft = readDraft(agent.projectId, agent.id)
          if (!mounted.current && storedDraft !== text)
            writeDraft(agent.projectId, agent.id, [text, storedDraft].filter(Boolean).join('\n'))
        } else {
          if (!scheduling) draft.clear()
          if (readDraft(agent.projectId, agent.id) === text)
            writeDraft(agent.projectId, agent.id, '')
          setEmpty(true)
          if (expanded && field.form) bounceHeight(field.form, () => setExpanded(false))
        }
        finishSubmittingDraft(hash)
        if (!mounted.current) reloadDraft(hash)
      }}
    >
      <AttachmentList draft={draft} busy={busy} hidden={attachmentsHidden} />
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
          if (busy || removing || shellMode || !event.clipboardData) return
          const pasted = clipboardFiles(event.clipboardData)
          if (!pasted.length) return
          event.preventDefault()
          addFiles(pasted)
        }}
        onInput={(event) => {
          applyInput(event.currentTarget as HTMLTextAreaElement, (event as InputEvent).isComposing)
          followSlashCommand(event)
        }}
        onClick={followSlashCommand}
        onKeyUp={(event) => {
          if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key))
            followSlashCommand(event)
        }}
        onSelect={(event) => {
          const { selectionStart, selectionEnd } = event.currentTarget as HTMLTextAreaElement
          if (selectionStart !== selectionEnd) slashMenu.close()
        }}
        onBlur={() => {
          if (!usesTouchKeyboard()) slashMenu.close()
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
          if (offersSlashItems && slashMenu.handleKey(event)) return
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
        disabled={busy}
        onClick={(event) => {
          const rect = (event.currentTarget as HTMLButtonElement).getBoundingClientRect()
          if (!attachMenu.current) return
          attachMenu.current.style.left = rect.left + 'px'
          attachMenu.current.style.bottom = innerHeight - rect.top + 6 + 'px'
        }}
      >
        <StrokeIcon size={22} strokeWidth={2.2} path="M12 5v14M5 12h14" />
      </button>
      <BrowseFiles />
      <div id={attachMenuId} class="attach-menu" popover="auto" ref={attachMenu}>
        <button
          type="button"
          disabled={!canAttach || scheduling}
          onClick={() => {
            attachMenu.current?.hidePopover()
            focusInput()
            fileInput.current?.click()
          }}
        >
          <StrokeIcon path={paperclipPath} size={20} />
          ファイルをアップロード
        </button>
        {!agent.isolation && (
          <>
            <button
              type="button"
              onClick={() => {
                attachMenu.current?.hidePopover()
                openDelegation(shellMode ? undefined : input.current?.value)
              }}
            >
              <StrokeIcon path={agentIconPath} size={20} />
              エージェントに委譲
            </button>
            {isolationEnabled.value && (
              <button
                type="button"
                onClick={() => {
                  attachMenu.current?.hidePopover()
                  openIsolatedRequest()
                }}
              >
                <StrokeIcon path={boxIconPath} size={20} />
                隔離エージェントを作成
              </button>
            )}
          </>
        )}
        <ToggleSwitch
          label={
            <span class="schedule-label">
              <StrokeIcon path={clockIconPath} size={20} />
              予約送信
            </span>
          }
          on={scheduling}
          disabled={!canSchedule}
          onChange={setSchedulingOn}
        />
        {scheduling && <ScheduleTime />}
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
          <ComposerUsage agent={agent} />
        )}
        <ContextMeter agent={agent} />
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
          data-scheduled={String(scheduling)}
          disabled={disabled || !!limitWarning || removing || (empty && !hasFiles)}
        >
          <StrokeIcon
            size={24}
            strokeWidth={scheduling ? 2.2 : 2.4}
            path={scheduling ? clockIconPath : 'M12 21V3m-7 7 7-7 7 7'}
          />
        </button>
      )}
      <SlashMenu
        items={offersSlashItems ? slashMenu.items : []}
        grouped={slashMenu.grouped}
        activeIndex={slashMenu.activeIndex}
        onActivate={slashMenu.setActiveIndex}
        onSelect={(item) => {
          if (input.current) slashMenu.complete(input.current, item)
        }}
      />
    </form>
  )
}
