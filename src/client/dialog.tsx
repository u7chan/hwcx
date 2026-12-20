import type { Child } from 'hono/jsx'
import './dialog.css'

export function showDialog(dialog: HTMLDialogElement | null) {
  if (!dialog) return
  dialog.showModal()
  dialog.querySelector('.dialog-body')?.scrollTo(0, 0)
}

function isOutside(element: HTMLElement, { clientX, clientY }: MouseEvent) {
  const { left, right, top, bottom } = element.getBoundingClientRect()
  return clientX < left || clientX > right || clientY < top || clientY > bottom
}

export function DialogFrame({
  dialogRef,
  className,
  children,
  closesOnOutsideTap = false,
  preventCancel = false,
  onClose,
}: {
  dialogRef: { current: HTMLDialogElement | null }
  className?: string
  children: Child
  closesOnOutsideTap?: boolean
  preventCancel?: boolean
  onClose?: () => void
}) {
  return (
    <dialog
      class={className ? `agent-dialog ${className}` : 'agent-dialog'}
      ref={dialogRef}
      onClose={onClose}
      onCancel={(event: Event) => {
        if (preventCancel) event.preventDefault()
      }}
      onClick={(event) => {
        const dialog = dialogRef.current
        if (closesOnOutsideTap && dialog && event.target === dialog && isOutside(dialog, event))
          dialog.close()
      }}
    >
      {children}
    </dialog>
  )
}

export function DialogForm({
  title,
  children,
  footerNote,
  confirmLabel,
  coveredBySubpage = false,
}: {
  title: string
  children: Child
  footerNote?: Child
  confirmLabel?: string
  coveredBySubpage?: boolean
}) {
  return (
    <form method="dialog" data-covered={String(coveredBySubpage)}>
      <strong>{title}</strong>
      <div class="dialog-body">{children}</div>
      <footer>
        {footerNote}
        <button>{confirmLabel ? 'キャンセル' : '閉じる'}</button>
        {confirmLabel && (
          <button class="danger" value="confirm">
            {confirmLabel}
          </button>
        )}
      </footer>
    </form>
  )
}

export function Dialog({
  dialogRef,
  closesOnOutsideTap,
  onClose,
  ...form
}: Omit<Parameters<typeof DialogFrame>[0], 'children'> & Parameters<typeof DialogForm>[0]) {
  return (
    <DialogFrame dialogRef={dialogRef} closesOnOutsideTap={closesOnOutsideTap} onClose={onClose}>
      <DialogForm {...form} />
    </DialogFrame>
  )
}
