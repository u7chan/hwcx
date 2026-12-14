import { signal } from 'hono/jsx/signal'

type Confirmation = {
  description: string
  label: string
  onConfirm: () => void
}

export const dialogMessage = signal<{ message: string; confirmation?: Confirmation } | null>(null)

export function showMessage(message: string, confirmation?: Confirmation) {
  dialogMessage.value = { message, confirmation }
}

export function clearMessage() {
  dialogMessage.value = null
}
