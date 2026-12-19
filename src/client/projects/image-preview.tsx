import { useRef, useState } from 'hono/jsx'
import './image-preview.css'

export function ImagePreview({
  src,
  alt,
  disabled,
}: {
  src: string
  alt: string
  disabled?: boolean
}) {
  const viewer = useRef<HTMLDialogElement>(null)
  const [failed, setFailed] = useState<string>()
  if (failed === src) return <>{alt}</>
  return (
    <>
      <button
        type="button"
        class="thumbnail"
        disabled={disabled}
        aria-haspopup="dialog"
        onClick={() => viewer.current?.showModal()}
      >
        <img src={src} loading="lazy" alt={alt} onError={() => setFailed(src)} />
      </button>
      <dialog class="image-viewer" ref={viewer} onClick={() => viewer.current?.close()}>
        <button type="button">
          <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
            <path
              d="M6 6L18 18M18 6L6 18"
              stroke="currentColor"
              stroke-width="2.2"
              stroke-linecap="round"
            />
          </svg>
        </button>
        <img loading="lazy" src={src} alt={alt} />
      </dialog>
    </>
  )
}
