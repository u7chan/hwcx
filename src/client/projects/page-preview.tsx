import { useEffect, useRef } from 'hono/jsx'
import { closePagePreview, openPagePreview, pagePreview } from './page-preview-store'
import { Spinner } from './status-icon'
import { StrokeIcon } from './stroke-icon'

export function PageButtons({ paths }: { paths: string[] }) {
  return (
    <div class="message-pages">
      {paths.map((path) => (
        <button
          key={path}
          type="button"
          class="file-chip"
          aria-haspopup="dialog"
          onClick={() => void openPagePreview(path)}
        >
          <StrokeIcon
            path="M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z M3 9h18 M6.5 6.5h.01 M9.5 6.5h.01"
            size={18}
          />
          <span>{path}</span>
          <span class="open-label">を開く</span>
        </button>
      ))}
    </div>
  )
}

export function PagePreview() {
  const dialog = useRef<HTMLDialogElement>(null)
  const preview = pagePreview.value
  const open = !!preview
  useEffect(() => {
    if (open) dialog.current?.showModal()
  }, [open])
  useEffect(() => closePagePreview, [])
  return (
    <dialog class="page-preview" ref={dialog} onClose={closePagePreview}>
      <header>
        <strong title={preview?.path}>{preview?.path}</strong>
        <button
          type="button"
          title="再読み込み"
          disabled={!preview?.url && !preview?.error}
          onClick={() => preview && void openPagePreview(preview.path)}
        >
          <StrokeIcon path="M20 5v5h-5 M19.5 10a8 8 0 1 0 .5 4" />
        </button>
        <button type="button" title="閉じる" onClick={() => dialog.current?.close()}>
          <StrokeIcon path="M6 6l12 12M18 6 6 18" />
        </button>
      </header>
      {preview?.url ? (
        <iframe
          key={preview.url}
          src={preview.url}
          title={preview.path}
          sandbox="allow-scripts allow-forms allow-modals"
        />
      ) : (
        <p>{preview?.error ?? <Spinner label="読み込み中" size={24} />}</p>
      )}
    </dialog>
  )
}
