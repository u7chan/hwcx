import { signal } from 'hono/jsx/signal'

export const dialogMessage = signal('')

export function showMessage(message: string) {
  dialogMessage.value = message
}

export function clearMessage() {
  dialogMessage.value = ''
}
