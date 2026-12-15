import type { Child } from 'hono/jsx'
import './dialog.css'

function isOutside(element: HTMLElement, { clientX, clientY }: MouseEvent) {
  const { left, right, top, bottom } = element.getBoundingClientRect()
  return clientX < left || clientX > right || clientY < top || clientY > bottom
}

export function Dialog({
  dialogRef,
  title,
  children,
  confirmLabel,
  closesOnOutsideTap = false,
  onClose,
}: {
  dialogRef: { current: HTMLDialogElement | null }
  title: string
  children: Child
  confirmLabel?: string
  closesOnOutsideTap?: boolean
  onClose?: () => void
}) {
  return (
    <dialog
      class="agent-dialog"
      ref={dialogRef}
      onClose={onClose}
      onClick={(event) => {
        const dialog = dialogRef.current
        if (closesOnOutsideTap && dialog && event.target === dialog && isOutside(dialog, event))
          dialog.close()
      }}
    >
      <form method="dialog">
        <strong>{title}</strong>
        {children}
        <footer>
          <button>{confirmLabel ? 'キャンセル' : '閉じる'}</button>
          {confirmLabel && (
            <button class="danger" value="confirm">
              {confirmLabel}
            </button>
          )}
        </footer>
      </form>
    </dialog>
  )
}
