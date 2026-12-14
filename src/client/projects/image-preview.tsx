import { useRef } from 'hono/jsx'

export function ImagePreview({
  src,
  index,
  disabled,
}: {
  src: string
  index: number
  disabled?: boolean
}) {
  const viewer = useRef<HTMLDialogElement>(null)
  return (
    <>
      <button
        type="button"
        class="thumbnail"
        disabled={disabled}
        aria-label={`画像${index + 1}を拡大`}
        aria-haspopup="dialog"
        onClick={() => viewer.current?.showModal()}
      >
        <img src={src} loading="lazy" alt={`添付画像${index + 1}`} />
      </button>
      <dialog
        class="image-viewer"
        ref={viewer}
        aria-label="添付画像のプレビュー"
        onClick={(event) => {
          if (event.target === viewer.current) viewer.current?.close()
        }}
      >
        <button
          type="button"
          aria-label="プレビューを閉じる"
          onClick={() => viewer.current?.close()}
        >
          <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
            <path
              d="M6 6L18 18M18 6L6 18"
              stroke="currentColor"
              stroke-width="2.2"
              stroke-linecap="round"
            />
          </svg>
        </button>
        <img loading="lazy" src={src} alt="添付画像" />
      </dialog>
    </>
  )
}
