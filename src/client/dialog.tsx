import { useId, type Child } from 'hono/jsx'

export function Dialog({
  dialogRef,
  title,
  children,
  confirmLabel,
  onClose,
}: {
  dialogRef: { current: HTMLDialogElement | null }
  title: string
  children: Child
  confirmLabel?: string
  onClose: () => void
}) {
  const id = useId()
  return (
    <dialog class="agent-dialog" ref={dialogRef} aria-labelledby={id} onClose={onClose}>
      <form method="dialog">
        <strong id={id}>{title}</strong>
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
