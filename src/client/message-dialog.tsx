import { Dialog, showDialog } from './dialog'
import { useEffect, useRef } from 'hono/jsx'
import { clearMessage, dialogMessage } from './dialog-store'

export function MessageDialog() {
  const dialog = useRef<HTMLDialogElement>(null)
  const message = dialogMessage.value
  const confirmation = message?.confirmation
  useEffect(() => {
    if (message && dialog.current) {
      dialog.current.returnValue = ''
      showDialog(dialog.current)
    }
  }, [message])

  return (
    <Dialog
      dialogRef={dialog}
      title={message?.message ?? ''}
      confirmLabel={confirmation?.label}
      onClose={() => {
        clearMessage()
        if (dialog.current?.returnValue === 'confirm') confirmation?.onConfirm()
      }}
    >
      {confirmation && <small>{confirmation.description}</small>}
      {message?.commandOutput && <pre class="command-output">{message.commandOutput}</pre>}
    </Dialog>
  )
}
