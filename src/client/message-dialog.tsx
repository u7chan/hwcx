import { Dialog, showDialog } from './dialog'
import { useEffect, useRef, useState } from 'hono/jsx'
import { clearMessage, dialogMessage } from './dialog-store'

export function MessageDialog() {
  const dialog = useRef<HTMLDialogElement>(null)
  const message = dialogMessage.value
  const confirmation = message?.confirmation
  const requiredText = confirmation?.requiredText
  const [typedText, setTypedText] = useState('')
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
      confirmDisabled={!!requiredText && typedText.trim() !== requiredText.value.trim()}
      onClose={() => {
        setTypedText('')
        clearMessage()
        if (dialog.current?.returnValue === 'confirm') confirmation?.onConfirm()
      }}
    >
      {confirmation && <small>{confirmation.description}</small>}
      {message?.details?.map((detail) => (
        <small key={detail}>{detail}</small>
      ))}
      {requiredText && (
        <label class="required-text">
          <small>{requiredText.label}</small>
          <input
            value={typedText}
            autocapitalize="none"
            autocomplete="off"
            spellcheck={false}
            onInput={(event) => setTypedText((event.target as HTMLInputElement).value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.preventDefault()
            }}
          />
        </label>
      )}
      {message?.commandOutput && <pre class="command-output">{message.commandOutput}</pre>}
    </Dialog>
  )
}
