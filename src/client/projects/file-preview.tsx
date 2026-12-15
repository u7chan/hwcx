import { useEffect, useRef } from 'hono/jsx'
import type { LinkedFile } from '../../server/conversation/linked-files'
import { Resizer } from '../resizer'
import { CopyButton } from './copy-button'
import {
  closeFilePreview,
  fileUrl,
  filePreview,
  filePreviewShown,
  indentGuides,
  loadFilePreview,
  openFilePreview,
  rawPreview,
  setIndentGuides,
} from './file-preview-store'
import { MiddleEllipsis } from './middle-ellipsis'
import { Spinner } from './status-icon'
import { StrokeIcon, fileIconPath } from './stroke-icon'
import { TextPreview, indentedExtensions, textLines } from './text-preview'

const downloadIconPath = 'M12 4v11m-5-5 5 5 5-5 M5 20h14'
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

export function FileLinks({ links }: { links: LinkedFile[] }) {
  return (
    <div class="message-links">
      {links.map((link) =>
        link.view === 'pdf' ? (
          <a
            key={link.path}
            class="file-chip"
            href={fileUrl(link.path)}
            target="_blank"
            rel="noreferrer"
          >
            <StrokeIcon path={fileIconPath} size={18} />
            <FilePath path={link.path} />
            <span class="link-action">を開く</span>
          </a>
        ) : link.view === 'download' ? (
          <a key={link.path} class="file-chip" href={fileUrl(link.path)} download>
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
            onClick={() => void openFilePreview(link)}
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

function PreviewTitle() {
  const preview = filePreview.value
  if (!preview) return <div class="preview-title" />
  const { path, text, size, encoding } = preview
  const nameStart = path.lastIndexOf('/') + 1
  const details = [
    size !== undefined && formatSize(size),
    text !== undefined && `${textLines(text).length.toLocaleString()}行`,
    encoding,
    path.slice(0, nameStart),
  ]
  return (
    <div class="preview-title" title={path}>
      <strong>
        <FilePath path={path.slice(nameStart)} />
      </strong>
      <small>
        {details.filter(Boolean).map((detail) => (
          <span>{detail}</span>
        ))}
      </small>
    </div>
  )
}

function Choice({
  labels,
  second,
  onChange,
}: {
  labels: [string, string]
  second: boolean
  onChange: (second: boolean) => void
}) {
  return (
    <div class="view-switch mode-switch" role="group">
      {labels.map((label, i) => (
        <button
          key={label}
          type="button"
          aria-pressed={second === (i === 1) ? 'true' : 'false'}
          onClick={() => onChange(i === 1)}
        >
          {label}
        </button>
      ))}
    </div>
  )
}

function PreviewOptions() {
  const path = filePreview.value?.path ?? ''
  if (indentedExtensions.test(path))
    return (
      <div class="preview-options">
        <span>インデント線</span>
        <Choice labels={['OFF', 'ON']} second={indentGuides.value} onChange={setIndentGuides} />
      </div>
    )
  if (!/\.(?:csv|md|html?)$/i.test(path)) return null
  return (
    <div class="preview-options">
      <Choice
        labels={[/\.csv$/i.test(path) ? '表' : 'プレビュー', 'Raw']}
        second={rawPreview.value}
        onChange={(raw) => (rawPreview.value = raw)}
      />
    </div>
  )
}

function PreviewBody() {
  const preview = filePreview.value
  const raw = rawPreview.value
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
      <TextPreview
        text={preview.text}
        path={preview.path}
        raw={raw}
        indentGuides={indentGuides.value}
      />
    )
  return <p class="preview-notice">{preview?.error ?? <Spinner label="読み込み中" size={24} />}</p>
}

const minSideBySideWidth = 800

function isPreviewInHistory() {
  return !!history.state?.filePreview
}

function closeOnBack(preview: HTMLDialogElement, event: PopStateEvent) {
  if (!preview.open) return
  preview.close()
  const browserAnimatesBack = event.hasUAVisualTransition ?? true
  if (browserAnimatesBack) preview.getAnimations().forEach((animation) => animation.finish())
}

function useSideBySideWhenWide(dialog: { current: HTMLDialogElement | null }, open: boolean) {
  useEffect(() => {
    const preview = dialog.current
    const conversation = preview?.parentElement
    if (!open || !preview || !conversation) return
    const place = () => {
      const sideBySide = conversation.clientWidth >= minSideBySideWidth
      const alreadyPlaced = preview.open && sideBySide === !preview.matches(':modal')
      if (alreadyPlaced) return
      preview.close()
      preview.classList.toggle('side-by-side', sideBySide)
      if (sideBySide) return preview.show()
      if (!isPreviewInHistory()) history.pushState({ filePreview: true }, '')
      preview.showModal()
    }
    place()
    const onPopState = (event: PopStateEvent) => closeOnBack(preview, event)
    window.addEventListener('popstate', onPopState)
    const observer = new ResizeObserver(() => {
      if (preview.open) place()
    })
    observer.observe(conversation)
    return () => {
      observer.disconnect()
      window.removeEventListener('popstate', onPopState)
    }
  }, [open])
}

function resizePreview(left: number, handle: HTMLElement) {
  const conversation = handle.closest<HTMLElement>('.conversation')!
  const { right, width } = conversation.getBoundingClientRect()
  conversation.parentElement!.style.setProperty(
    '--preview-width',
    `${((right - left) / width) * 100}%`,
  )
}

export function FilePreview() {
  const dialog = useRef<HTMLDialogElement>(null)
  const preview = filePreview.value
  const loading = !preview?.url && preview?.text === undefined && !preview?.error
  useSideBySideWhenWide(dialog, filePreviewShown.value)
  return (
    <dialog
      class="file-preview"
      ref={dialog}
      closedby="closerequest"
      onClose={() => {
        const element = dialog.current
        if (!element || element.open) return
        if (isPreviewInHistory()) history.back()
        const slides = element.getAnimations().map((animation) => animation.finished)
        void closeFilePreview(Promise.allSettled(slides))
      }}
    >
      <header>
        <PreviewTitle />
        {preview?.text !== undefined && <CopyButton text={preview.text} />}
        {preview && (
          <a title="ダウンロード" href={fileUrl(preview.path)} download>
            <StrokeIcon path={downloadIconPath} />
          </a>
        )}
        <button
          type="button"
          title="再読み込み"
          disabled={loading}
          onClick={() => preview && void loadFilePreview(preview)}
        >
          <StrokeIcon path="M20 5v5h-5 M19.5 10a8 8 0 1 0 .5 4" />
        </button>
        <button type="button" title="閉じる" onClick={() => dialog.current?.close()}>
          <StrokeIcon path="M6 6l12 12M18 6 6 18" />
        </button>
      </header>
      <PreviewOptions />
      <PreviewBody />
      <Resizer onResize={resizePreview} />
    </dialog>
  )
}
