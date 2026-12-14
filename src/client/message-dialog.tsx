import { useEffect, useRef } from 'hono/jsx'
import { clearMessage, dialogMessage } from './dialog-store'

export function MessageDialog() {
  const dialog = useRef<HTMLDialogElement>(null)
  const message = dialogMessage.value
  const confirmation = message?.confirmation
  useEffect(() => {
    if (message && dialog.current) {
      dialog.current.returnValue = ''
      dialog.current.showModal()
    }
  }, [message])

  return (
    <dialog
      class="agent-dialog"
      ref={dialog}
      aria-labelledby="dialog-message"
      onClose={() => {
        clearMessage()
        if (dialog.current?.returnValue === 'confirm') confirmation?.onConfirm()
      }}
    >
      <form method="dialog">
        <strong id="dialog-message">{message?.message}</strong>
        {confirmation && <small>{confirmation.description}</small>}
        <footer>
          <button>{confirmation ? 'キャンセル' : '閉じる'}</button>
          {confirmation && (
            <button class="danger" value="confirm">
              {confirmation.label}
            </button>
          )}
        </footer>
      </form>
    </dialog>
  )
}
