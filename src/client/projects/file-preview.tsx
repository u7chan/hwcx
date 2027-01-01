import { useRef } from 'hono/jsx'
import { showMessage } from '../dialog-store'
import { ModeSwitch } from '../mode-switch'
import { Resizer } from '../resizer'
import { appSettings, changeAppSettings } from '../settings/app-settings-store'
import { ToggleSwitch } from '../toggle-switch'
import { WorktreePlace } from './agent-place'
import { CommitBody, CommitTitle } from './commit-preview'
import { CopyButton, copyText, useCopied } from './copy-button'
import { DiffPreview } from './diff-preview'
import { EnvFileForm } from './env-file-form'
import { deleteEnvFile, envEditor } from './env-file-store'
import { FilePath } from './file-path'
import {
  canSplitDiff,
  closeFilePreview,
  commitPreview,
  diffShown,
  fileDiff,
  fileListShown,
  filePreview,
  filePreviewOpen,
  fileUrl,
  hasDiff,
  hasRawView,
  loadFilePreview,
  openFilePreview,
  previewBesideChat,
  previewMatchesWorkspace,
  rawPreview,
  rawSwitchInBar,
  returnToAgentPreview,
  setDiffShown,
  setRawPreview,
  treeBesidePreview,
  type FilePreviewState,
  type PreviewFile,
} from './file-preview-store'
import { FileTree } from './file-tree'
import { editsEnvFile, splitPath, withheldText } from './file-tree-store'
import { Notice } from './notice'
import { OptionsMenu } from './options-menu'
import { PathActions } from './path-actions'
import {
  backToFileList,
  fileFromListPage,
  previewPagesInHistory,
  resizePanel,
  resizeTreeBesidePreview,
  useSideBySideWhenWide,
  useSlideBetweenPages,
  type Panes,
} from './preview-panes'
import { ChangedLineCounts, PreviewLoading, SplitToggle } from './preview-parts'
import { browsedWorktree, getSelectedAgent } from './projects-store'
import { addDraftReference } from './references-store'
import { StrokeIcon, checkIconPath, downloadIconPath, trashIconPath } from './stroke-icon'
import { TextPreview, indentedExtensions, textLines } from './text-preview'
import './file-preview.css'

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
        <ChangedLineCounts lines={fileDiff.value?.lines ?? []} />
      )}
      {canSplitDiff(preview) && <SplitToggle />}
    </div>
  )
}

function DiffBody({ split }: { split: boolean }) {
  const diff = fileDiff.value
  if (diff?.error) return <Notice icon="failed" text={diff.error} />
  if (!diff?.lines) return <PreviewLoading />
  if (!diff.lines.length) return <Notice icon="unchanged" text="表示できる差分はありません" />
  return <DiffPreview key={String(split)} lines={diff.lines} split={split} />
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
      <OptionsMenu triggerClass="agent-options" menuHeight={338} menuRef={menu}>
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

export function FilePreview() {
  const dialog = useRef<HTMLDialogElement>(null)
  const matchesWorkspace = previewMatchesWorkspace.value
  const preview = matchesWorkspace ? filePreview.value : null
  const commit = matchesWorkspace ? commitPreview.value : null
  const listed = matchesWorkspace && fileListShown.value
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
  const place = worktree ?? getSelectedAgent()
  function addDraftAndClose(path: string) {
    addDraftReference(path)
    if (dialog.current?.matches(':modal')) close()
  }
  const addToInput = worktree ? undefined : addDraftAndClose
  const browserMovesPage = useRef(false)
  useSideBySideWhenWide(dialog, filePreviewOpen.value, browserMovesPage)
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
          {place && (
            <WorktreePlace projectId={place.projectId} worktreeId={place.worktreeId} copyPath />
          )}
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
