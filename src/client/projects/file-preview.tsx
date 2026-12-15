import { useEffect, useRef } from 'hono/jsx'
import type { LinkedFile } from '../../server/conversation/linked-files'
import { CopyButton } from './copy-button'
import {
  closeFilePreview,
  csvView,
  fileUrl,
  filePreview,
  openFilePreview,
} from './file-preview-store'
import { MiddleEllipsis } from './middle-ellipsis'
import { Spinner } from './status-icon'
import { StrokeIcon, fileIconPath } from './stroke-icon'
import { TextPreview, textLines } from './text-preview'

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

function CsvViewSwitch() {
  return (
    <div class="csv-views">
      <div class="project-modes mode-switch" role="group">
        {(['table', 'raw'] as const).map((view) => (
          <button
            key={view}
            type="button"
            aria-pressed={csvView.value === view ? 'true' : 'false'}
            onClick={() => (csvView.value = view)}
          >
            {view === 'table' ? '表' : 'Raw'}
          </button>
        ))}
      </div>
    </div>
  )
}

function PreviewBody() {
  const preview = filePreview.value
  if (preview?.url)
    return (
      <iframe
        key={preview.url}
        src={preview.url}
        title={preview.path}
        sandbox="allow-scripts allow-forms allow-modals"
      />
    )
  if (preview?.text !== undefined)
    return <TextPreview text={preview.text} path={preview.path} raw={csvView.value === 'raw'} />
  return <p class="preview-notice">{preview?.error ?? <Spinner label="読み込み中" size={24} />}</p>
}

export function FilePreview() {
  const dialog = useRef<HTMLDialogElement>(null)
  const preview = filePreview.value
  const open = !!preview
  const loading = !preview?.url && preview?.text === undefined && !preview?.error
  useEffect(() => {
    if (open) dialog.current?.showModal()
  }, [open])
  useEffect(() => closeFilePreview, [])
  return (
    <dialog class="file-preview" ref={dialog} onClose={closeFilePreview}>
      <header>
        <PreviewTitle />
        {preview?.text !== undefined && <CopyButton text={preview.text} />}
        {preview?.view === 'text' && (
          <a title="ダウンロード" href={fileUrl(preview.path)} download>
            <StrokeIcon path={downloadIconPath} />
          </a>
        )}
        <button
          type="button"
          title="再読み込み"
          disabled={loading}
          onClick={() => preview && void openFilePreview(preview)}
        >
          <StrokeIcon path="M20 5v5h-5 M19.5 10a8 8 0 1 0 .5 4" />
        </button>
        <button type="button" title="閉じる" onClick={() => dialog.current?.close()}>
          <StrokeIcon path="M6 6l12 12M18 6 6 18" />
        </button>
      </header>
      {preview && /\.csv$/i.test(preview.path) && <CsvViewSwitch />}
      <PreviewBody />
    </dialog>
  )
}
