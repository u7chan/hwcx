import { signal } from 'hono/jsx/signal'

type Confirmation = {
  description: string
  label: string
  requiredText?: { label: string; value: string }
  onConfirm: () => void
}

export const dialogMessage = signal<{
  message: string
  confirmation?: Confirmation
  details?: string[]
  commandOutput?: string
} | null>(null)

export function showMessage(message: string, confirmation?: Confirmation, details?: string[]) {
  dialogMessage.value = { message, confirmation, details }
}

export function showCommandFailure(message: string, commandOutput: string) {
  dialogMessage.value = { message, commandOutput }
}

export function clearMessage() {
  dialogMessage.value = null
}
