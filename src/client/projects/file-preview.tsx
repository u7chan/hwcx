import { useEffect, useId, useLayoutEffect, useRef, useState } from 'hono/jsx'
import type { LinkedFile } from '../../server/conversation/linked-files'
import { showMessage } from '../dialog-store'
import { ModeSwitch } from '../mode-switch'
import { ToggleSwitch } from '../toggle-switch'
import { Resizer } from '../resizer'
import { CopyButton, copyText, useCopied } from './copy-button'
import { deleteEnvFile, envEditor } from './env-file-store'
import { EnvFileForm } from './env-file-form'
import type { DiffLine } from './diff'
import { DiffPreview, type FileJump } from './diff-preview'
import { LineCounts } from './line-counts'
import { Notice } from './notice'
import {
  agentFileUrl,
  canSplitDiff,
  closeFilePreview,
  commitPreview,
  type CommitFileStats,
  type CommitPreviewState,
  diffShown,
  fileDiff,
  hasDiff,
  hasRawView,
  setDiffShown,
  setPreviewBesideChat,
  setTreeBesidePreview,
  fileUrl,
  filePreview,
  type FilePreviewState,
  fileListShown,
  filePreviewShown,
  loadFilePreview,
  openAgentFilePreview,
  openFilePreview,
  previewBesideChat,
  previewRestored,
  rawSwitchInBar,
  returnToAgentPreview,
  type PreviewFile,
  rawPreview,
  setRawPreview,
  showFileList,
  treeBesidePreview,
} from './file-preview-store'
import { AgentPlace, WorktreePlace } from './agent-place'
import { formatDateTime } from './clock'
import { appSettings, changeAppSettings } from '../settings/app-settings-store'
import { InfoHint } from './info-hint'
import { FileTree } from './file-tree'
import { editsEnvFile, rememberedListScroll, splitPath, withheldText } from './file-tree-store'
import { browsedWorktree } from './projects-store'
import { addDraftReference } from './references-store'
import { MiddleEllipsis } from './middle-ellipsis'
import { OptionsMenu } from './options-menu'
import { PathActions } from './path-actions'
import { Spinner } from './status-icon'
import {
  StrokeIcon,
  checkIconPath,
  downloadIconPath,
  fileIconPath,
  trashIconPath,
} from './stroke-icon'
import { TextPreview, indentedExtensions, textLines } from './text-preview'
import './file-preview.css'

const pageIconPath =
  'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z M3 9h18 M6.5 6.5h.01 M9.5 6.5h.01'

function FilePath({ path }: { path: string }) {
  const tailLength = 10
  return (
    <MiddleEllipsis
      class="file-path"
      head={path.slice(0, -tailLength)}
      tail={path.slice(-tailLength)}
    />
  )
}

function AudioPlayer({ path }: { path: string }) {
  const [url] = useState(() => agentFileUrl(path))
  return (
    <div class="message-audio">
      <FilePath path={path} />
      <audio src={url} controls preload="metadata" />
    </div>
  )
}

export function FileLinks({ links }: { links: LinkedFile[] }) {
  return (
    <div class="message-links">
      {links.map((link) =>
        link.view === 'audio' ? (
          <AudioPlayer key={link.path} path={link.path} />
        ) : link.view === 'pdf' ? (
          <a
            key={link.path}
            class="file-chip"
            href={agentFileUrl(link.path)}
            target="_blank"
            rel="noreferrer"
          >
            <StrokeIcon path={fileIconPath} size={18} />
            <FilePath path={link.path} />
            <span class="link-action">を開く</span>
          </a>
        ) : link.view === 'download' ? (
          <a key={link.path} class="file-chip" href={agentFileUrl(link.path)} download>
            <StrokeIcon path={downloadIconPath} size={18} />
            <FilePath path={link.path} />
            <span class="link-action">をダウンロード</span>
          </a>
        ) : (
          <button
            key={link.path}
            type="button"
            class="file-chip"
            aria-haspopup="dialog"
            onClick={() => void openAgentFilePreview(link)}
          >
            <StrokeIcon path={link.view === 'page' ? pageIconPath : fileIconPath} size={18} />
            <FilePath path={link.path} />
            <span class="link-action">を開く</span>
          </button>
        ),
      )}
    </div>
  )
}

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function CopyableFileName({ name }: { name: string }) {
  const [copied, setCopied] = useCopied()
  return (
    <button
      type="button"
      class="preview-file-name"
      data-copied={String(copied)}
      onClick={async (event) =>
        setCopied(await copyText(name, event.currentTarget as HTMLButtonElement))
      }
    >
      <FilePath path={name} />
      <StrokeIcon path={checkIconPath} size={18} strokeWidth={2.2} />
    </button>
  )
}

function PreviewTitle() {
  const path = filePreview.value?.path ?? ''
  return (
    <strong class="preview-title">
      {path && <CopyableFileName key={path} name={splitPath(path).name} />}
    </strong>
  )
}

function PreviewDetails({ preview }: { preview: FilePreviewState }) {
  const { path, text, size, encoding } = preview
  const details = [
    size !== undefined && formatSize(size),
    text !== undefined && `${textLines(text).length.toLocaleString()}行`,
    encoding,
  ].filter(Boolean)
  const { folder } = splitPath(path)
  if (!details.length && !folder) return null
  return (
    <small class="preview-details">
      {!!details.length && (
        <span>
          {details.map((detail) => (
            <span>{detail}</span>
          ))}
        </span>
      )}
      {folder && <span>{folder}</span>}
    </small>
  )
}

function RawSwitch({ path, onChoose }: { path: string; onChoose?: () => void }) {
  return (
    <ModeSwitch
      look="view-switch"
      value={rawPreview.value}
      options={[
        [false, /\.csv$/i.test(path) ? '表' : 'プレビュー'],
        [true, 'Raw'],
      ]}
      onChange={(raw) => {
        setRawPreview(raw)
        onChoose?.()
      }}
    />
  )
}

function PreviewOptions({ path, onChoose }: { path: string; onChoose: () => void }) {
  if (indentedExtensions.test(path))
    return (
      <ToggleSwitch
        label="インデント線"
        on={appSettings.value.indentGuides}
        onChange={(shown) => {
          changeAppSettings({ indentGuides: shown })
          onChoose()
        }}
      />
    )
  if (!hasRawView(path) || previewBesideChat.value) return null
  return (
    <div class="preview-options">
      <RawSwitch path={path} onChoose={onChoose} />
    </div>
  )
}

function PreviewBar({ preview }: { preview: FilePreviewState }) {
  const lines = fileDiff.value?.lines ?? []
  const count = (kind: DiffLine['kind']) => lines.filter((line) => line.kind === kind).length
  const changed = hasDiff(preview)
  const switchesRaw = !diffShown.value && rawSwitchInBar(preview)
  if (!changed && !switchesRaw) return null
  return (
    <div class="preview-bar">
      {preview.change === 'D' && <span class="deleted-file">削除したファイル</span>}
      {changed && preview.change !== 'D' && (
        <ModeSwitch
          look="view-switch"
          value={diffShown.value}
          options={[
            [true, '差分'],
            [false, 'ファイル'],
          ]}
          onChange={setDiffShown}
        />
      )}
      {switchesRaw ? (
        <span class="raw-switch">
          <RawSwitch path={preview.path} />
        </span>
      ) : (
        <LineCounts added={count('added')} removed={count('removed')} />
      )}
      {canSplitDiff(preview) && <SplitToggle />}
    </div>
  )
}

function SplitToggle() {
  return (
    <button
      type="button"
      class="split-toggle"
      aria-pressed={appSettings.value.splitDiff ? 'true' : 'false'}
      onClick={() => changeAppSettings({ splitDiff: !appSettings.value.splitDiff })}
    >
      <StrokeIcon path="M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM12 4v16" />
      2列
    </button>
  )
}

function CommitTitle({ commit }: { commit: CommitPreviewState }) {
  return (
    <strong class="preview-title commit-title">
      <InfoHint
        copyValues={commit.fullHash ? [commit.fullHash] : undefined}
        details={() => (
          <span class="commit-details">
            <span>{commit.subject}</span>
            {commit.committedAtMs !== undefined && (
              <small>
                <span>{commit.author}</span>
                <span>{formatDateTime(commit.committedAtMs)}</span>
              </small>
            )}
          </span>
        )}
      >
        {() => (
          <>
            <code>{commit.hash}</code>
            <span class="commit-subject">{commit.subject}</span>
          </>
        )}
      </InfoHint>
    </strong>
  )
}

const fileChangeLabels = { A: '追加', D: '削除' }

function placeBelow(menu: HTMLElement, trigger: HTMLElement) {
  const { left, bottom } = trigger.getBoundingClientRect()
  menu.style.top = bottom + 'px'
  menu.style.left = left + 'px'
  menu.style.maxHeight = innerHeight - bottom - 12 + 'px'
}

function CommitFileMenu({
  files,
  choose,
}: {
  files: CommitFileStats[]
  choose: (file: number) => void
}) {
  const id = useId()
  const menu = useRef<HTMLDivElement>(null)
  return (
    <>
      <button
        type="button"
        class="commit-files"
        popovertarget={id}
        onClick={(event) => placeBelow(menu.current!, event.currentTarget as HTMLElement)}
      >
        {files.length}ファイル
        <StrokeIcon path="m6 9 6 6 6-6" size={16} />
      </button>
      <div id={id} class="agent-menu commit-file-menu" popover="auto" ref={menu}>
        {files.map(({ path, change, added, removed }, index) => (
          <button
            type="button"
            key={path}
            onClick={() => {
              menu.current?.hidePopover()
              choose(index)
            }}
          >
            <FilePath path={path} />
            {(change === 'A' || change === 'D') && (
              <span class="menu-note">{fileChangeLabels[change]}</span>
            )}
            <LineCounts added={added} removed={removed} />
          </button>
        ))}
      </div>
    </>
  )
}

function CommitBody({ commit, split }: { commit: CommitPreviewState; split: boolean }) {
  const [jump, setJump] = useState<FileJump | null>(null)
  if (commit.error) return <Notice icon="failed" text={commit.error} />
  if (!commit.lines || !commit.files) return <PreviewLoading />
  if (!commit.lines.length) return <Notice icon="unchanged" text="表示できる差分はありません" />
  const count = (kind: DiffLine['kind']) =>
    commit.lines!.filter((line) => line.kind === kind).length
  return (
    <>
      <div class="preview-bar">
        <CommitFileMenu files={commit.files} choose={(file) => setJump({ file })} />
        <LineCounts added={count('added')} removed={count('removed')} />
        {previewBesideChat.value && <SplitToggle />}
      </div>
      <DiffPreview key={String(split)} lines={commit.lines} split={split} jump={jump} />
    </>
  )
}

function DiffBody({ split }: { split: boolean }) {
  const diff = fileDiff.value
  if (diff?.error) return <Notice icon="failed" text={diff.error} />
  if (!diff?.lines) return <PreviewLoading />
  if (!diff.lines.length) return <Notice icon="unchanged" text="表示できる差分はありません" />
  return <DiffPreview key={String(split)} lines={diff.lines} split={split} />
}

function PreviewLoading() {
  return (
    <p class="preview-notice">
      <Spinner size={24} />
    </p>
  )
}

function DeleteEnvFileItem({ path, close }: { path: string; close: () => void }) {
  if (envEditor.value?.path !== path || !envEditor.value.version) return null
  return (
    <button
      type="button"
      class="danger"
      onClick={() => {
        close()
        showMessage(`${splitPath(path).name} を削除しますか？`, {
          description:
            'ワークツリーは残ります。起動中のサーバーは、止めるまで読み込んだ値を使い続けます',
          label: '削除',
          onConfirm: async () => {
            if ((await deleteEnvFile(path)) && filePreview.peek()?.path === path) backToFileList()
          },
        })
      }}
    >
      <StrokeIcon path={trashIconPath} />
      削除
    </button>
  )
}

function isReadable({ change, withheld }: PreviewFile) {
  return change !== 'D' && !withheld
}

function PreviewMenu({
  preview,
  addToInput,
}: {
  preview: FilePreviewState
  addToInput?: (path: string) => void
}) {
  const menu = useRef<HTMLDivElement>(null)
  const close = () => menu.current?.hidePopover()
  const readable = isReadable(preview)
  const loading = readable && !preview.url && preview.text === undefined && !preview.error
  return (
    <div class="preview-menu">
      <OptionsMenu triggerClass="agent-options" menuHeight={294} menuRef={menu}>
        {!diffShown.value && readable && <PreviewOptions path={preview.path} onChoose={close} />}
        <PathActions path={preview.path} addToInput={addToInput} close={close} />
        {!preview.withheld && (
          <button
            type="button"
            disabled={loading}
            onClick={() => {
              close()
              void loadFilePreview(preview)
            }}
          >
            <StrokeIcon path="M20 5v5h-5 M19.5 10a8 8 0 1 0 .5 4" />
            再読み込み
          </button>
        )}
        {editsEnvFile(preview) && <DeleteEnvFileItem path={preview.path} close={close} />}
        <PreviewDetails preview={preview} />
      </OptionsMenu>
    </div>
  )
}

function PreviewBody({ split }: { split: boolean }) {
  const preview = filePreview.value
  const raw = rawPreview.value
  if (diffShown.value) return <DiffBody split={split} />
  if (preview && editsEnvFile(preview)) return <EnvFileForm />
  if (preview?.withheld) return <Notice icon="withheld" text={withheldText(preview)} />
  if (preview?.view === 'image' && preview.url)
    return (
      <div class="image-file">
        <img key={preview.url} src={preview.url} alt={preview.path} />
      </div>
    )
  if (preview?.view === 'audio' && preview.url)
    return (
      <div class="audio-file">
        <audio key={preview.url} src={preview.url} controls />
      </div>
    )
  if (preview?.url && !raw)
    return (
      <iframe
        key={preview.url}
        src={preview.url}
        title={preview.path}
        sandbox="allow-scripts allow-forms allow-modals"
      />
    )
  if (preview?.text !== undefined && (raw || preview.view === 'text'))
    return (
      <div class="copyable-text">
        <CopyButton key={preview.path} text={preview.text} />
        <TextPreview
          anchor={preview.anchor}
          text={preview.text}
          path={preview.path}
          raw={raw}
          indentGuides={appSettings.value.indentGuides}
        />
      </div>
    )
  if (!preview?.error) return <PreviewLoading />
  if (preview.size === undefined) return <Notice icon="failed" text={preview.error} />
  return (
    <Notice icon="unreadable" text={preview.error}>
      <a href={fileUrl(preview.path)} download>
        <StrokeIcon path={downloadIconPath} />
        ダウンロード
      </a>
    </Notice>
  )
}

const minPaneWidth = 400
const minSideBySideWidth = 2 * minPaneWidth
const minChatBesidePanesWidth = 320
const minTreeBesidePreviewWidth = minChatBesidePanesWidth + 2 * minPaneWidth

type Panes = 'tree' | 'page' | 'both'

const firstPage = 1
const fileFromListPage = 2

function previewPagesInHistory(): number {
  return history.state?.filePreview ?? 0
}

function pushPreviewHistory(pages: number) {
  for (let page = previewPagesInHistory() + 1; page <= pages; page++)
    history.pushState({ filePreview: page }, '')
}

function backToFileList() {
  if (previewPagesInHistory() === fileFromListPage) history.back()
  else showFileList()
}

function closeOnBack(preview: HTMLDialogElement, event: PopStateEvent) {
  preview.close()
  const browserAnimatesBack = event.hasUAVisualTransition ?? true
  if (browserAnimatesBack) preview.getAnimations().forEach((animation) => animation.finish())
}

function useSideBySideWhenWide(
  dialog: { current: HTMLDialogElement | null },
  open: boolean,
  browserMovesPage: { current: boolean },
) {
  useEffect(() => {
    const preview = dialog.current
    const host = preview?.parentElement
    if (!open || !preview || !host) return
    const place = () => {
      const sideBySide = host.clientWidth >= minSideBySideWidth
      setTreeBesidePreview(host.clientWidth >= minTreeBesidePreviewWidth)
      const alreadyPlaced = preview.open && sideBySide === !preview.matches(':modal')
      if (alreadyPlaced) return
      const listScroll = rememberedListScroll()
      preview.close()
      preview.classList.toggle('side-by-side', sideBySide)
      setPreviewBesideChat(sideBySide)
      if (sideBySide) preview.show()
      else {
        const pages = fileListShown.peek() && filePreview.peek() ? fileFromListPage : firstPage
        pushPreviewHistory(pages)
        preview.showModal()
      }
      preview.querySelector('.file-rows')?.scrollTo(0, listScroll)
      if (previewRestored.peek())
        for (const element of [preview, host])
          element.getAnimations().forEach((animation) => animation.finish())
    }
    place()
    const onPopState = (event: PopStateEvent) => {
      if (previewPagesInHistory()) {
        if (!fileListShown.peek()) return
        browserMovesPage.current = event.hasUAVisualTransition ?? true
        showFileList()
      } else if (preview.matches(':modal')) closeOnBack(preview, event)
    }
    window.addEventListener('popstate', onPopState)
    const observer = new ResizeObserver(() => {
      if (preview.open && preview.isConnected) place()
    })
    observer.observe(host)
    return () => {
      observer.disconnect()
      window.removeEventListener('popstate', onPopState)
    }
  }, [open])
}

function useSlideBetweenPages(
  dialog: { current: HTMLDialogElement | null },
  panes: Panes,
  browserMovesPage: { current: boolean },
) {
  const shownPanes = useRef(panes)
  useLayoutEffect(() => {
    const movedByBrowser = browserMovesPage.current
    browserMovesPage.current = false
    if (shownPanes.current === panes) return
    const pageSwitched = shownPanes.current !== 'both' && panes !== 'both'
    shownPanes.current = panes
    const listing = panes === 'tree'
    const still =
      !pageSwitched ||
      movedByBrowser ||
      previewRestored.peek() ||
      !dialog.current?.open ||
      matchMedia('(prefers-reduced-motion: reduce)').matches
    if (still) return
    dialog.current
      ?.querySelector(listing ? '.tree-pane' : '.preview-page')
      ?.animate(
        { translate: [listing ? '-20px' : '20px', '0px'], opacity: [0, 1] },
        { duration: 200, easing: 'cubic-bezier(0.2, 0.8, 0.3, 1)' },
      )
  }, [panes])
}

function paneWidths(handle: HTMLElement) {
  const dialog = handle.closest<HTMLElement>('.file-preview')!
  const host = dialog.parentElement!
  const { right, width } = host.getBoundingClientRect()
  return {
    style: host.parentElement!.style,
    hostWidth: width,
    panelLeft: dialog.getBoundingClientRect().left,
    pageRight:
      dialog.querySelector('.tree-pane:not([hidden])')?.getBoundingClientRect().left ?? right,
    right,
  }
}

function setPreviewWidth(style: CSSStyleDeclaration, width: number, hostWidth: number) {
  style.setProperty('--preview-width', `${(width / hostWidth) * 100}%`)
}

function resizePanel(left: number, handle: HTMLElement, panes: Panes) {
  const { style, hostWidth, pageRight, right } = paneWidths(handle)
  if (panes === 'tree') style.setProperty('--tree-width', `${right - left}px`)
  else setPreviewWidth(style, pageRight - left, hostWidth)
}

function resizeTreeBesidePreview(left: number, handle: HTMLElement) {
  const { style, hostWidth, panelLeft, right } = paneWidths(handle)
  const treeLeft = Math.min(Math.max(left, panelLeft + minPaneWidth), right - minPaneWidth)
  style.setProperty('--tree-width', `${right - treeLeft}px`)
  setPreviewWidth(style, treeLeft - panelLeft, hostWidth)
}

export function FilePreview() {
  const dialog = useRef<HTMLDialogElement>(null)
  const preview = filePreview.value
  const commit = commitPreview.value
  const listed = fileListShown.value
  const showsTree = listed && (!preview || (previewBesideChat.value && treeBesidePreview.value))
  const showsPage = !listed || !!preview
  const panes: Panes = showsTree && showsPage ? 'both' : showsTree ? 'tree' : 'page'
  const split = commit
    ? previewBesideChat.value && appSettings.value.splitDiff
    : !!preview && hasDiff(preview) && canSplitDiff(preview) && appSettings.value.splitDiff
  const close = () => {
    if (!returnToAgentPreview()) dialog.current?.close()
  }
  function openFromList(file: PreviewFile, showsDiff: boolean) {
    if (dialog.current?.matches(':modal')) history.pushState({ filePreview: fileFromListPage }, '')
    void openFilePreview(file, showsDiff)
  }
  const worktree = browsedWorktree.value
  function addDraftAndClose(path: string) {
    addDraftReference(path)
    if (dialog.current?.matches(':modal')) close()
  }
  const addToInput = worktree ? undefined : addDraftAndClose
  const browserMovesPage = useRef(false)
  useSideBySideWhenWide(dialog, filePreviewShown.value, browserMovesPage)
  useSlideBetweenPages(dialog, panes, browserMovesPage)
  return (
    <dialog
      class="file-preview"
      ref={dialog}
      data-listed={String(listed)}
      data-split={String(split)}
      data-panes={panes}
      closedby="closerequest"
      onCancel={(event: Event) => {
        if (event.target === dialog.current && returnToAgentPreview()) event.preventDefault()
      }}
      onClose={() => {
        const element = dialog.current
        if (!element || element.open) return
        if (previewPagesInHistory()) history.go(-previewPagesInHistory())
        const slides = element.getAnimations().map((animation) => animation.finished)
        void closeFilePreview(Promise.allSettled(slides))
      }}
    >
      {showsPage && (
        <div class="preview-page">
          <header>
            {panes === 'page' && (
              <button type="button" class="preview-back" onClick={listed ? backToFileList : close}>
                <StrokeIcon path="M20 12H4m7-7-7 7 7 7" />
              </button>
            )}
            {commit ? <CommitTitle commit={commit} /> : <PreviewTitle />}
            {preview && isReadable(preview) && (
              <a class="preview-download" href={fileUrl(preview.path)} download>
                <StrokeIcon path={downloadIconPath} />
              </a>
            )}
            {preview && <PreviewMenu preview={preview} addToInput={addToInput} />}
            <button
              type="button"
              class="preview-close"
              onClick={panes === 'both' ? backToFileList : close}
            >
              <StrokeIcon path="M6 6l12 12M18 6 6 18" />
            </button>
          </header>
          {commit ? (
            <CommitBody commit={commit} split={split} />
          ) : (
            <>
              {preview && <PreviewBar preview={preview} />}
              <PreviewBody split={split} />
            </>
          )}
        </div>
      )}
      <div class="tree-pane" hidden={!showsTree}>
        <header>
          {worktree ? <WorktreePlace {...worktree} /> : <AgentPlace />}
          <button type="button" class="preview-close" onClick={close}>
            <StrokeIcon path="M6 6l12 12M18 6 6 18" />
          </button>
        </header>
        <FileTree
          hidden={!showsTree}
          draggable={!worktree && previewBesideChat.value}
          open={openFromList}
          addToInput={addToInput}
        />
        {panes === 'both' && <Resizer onResize={resizeTreeBesidePreview} />}
      </div>
      <Resizer onResize={(left, handle) => resizePanel(left, handle, panes)} />
    </dialog>
  )
}
