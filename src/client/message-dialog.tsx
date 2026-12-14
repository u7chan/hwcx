import { useEffect, useRef } from 'hono/jsx'
import { clearMessage, dialogMessage } from './dialog-store'

export function MessageDialog() {
  const dialog = useRef<HTMLDialogElement>(null)
  const message = dialogMessage.value
  useEffect(() => {
    if (message) dialog.current?.showModal()
  }, [message])

  return (
    <dialog
      class="agent-dialog"
      ref={dialog}
      aria-labelledby="dialog-message"
      onClose={clearMessage}
    >
      <form method="dialog">
        <strong id="dialog-message">{message}</strong>
        <footer>
          <button>閉じる</button>
        </footer>
      </form>
    </dialog>
  )
}
