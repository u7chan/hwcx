import { Logo } from '../logo'
import type { Child } from 'hono/jsx'
import { authenticated, authError, registered, submitPin } from './auth-store'

export function AuthGate({ children }: { children: Child }) {
  if (authenticated.value === null) return null
  if (authenticated.value) return <>{children}</>
  return (
    <form
      class="login"
      onSubmit={(event) => {
        event.preventDefault()
        const form = event.currentTarget as HTMLFormElement
        void submitPin(String(new FormData(form).get('pin')))
        form.reset()
      }}
    >
      <Logo />
      <label for="pin">{registered.value ? 'PIN（6桁）' : '新しいPIN（6桁）'}</label>
      <input
        id="pin"
        name="pin"
        type="password"
        inputMode="numeric"
        pattern="[0-9]{6}"
        maxLength={6}
        required
        autoComplete={registered.value ? 'current-password' : 'new-password'}
      />
      <button type="submit">{registered.value ? 'ログイン' : 'PINを登録'}</button>
      <p role="alert">{authError.value}</p>
    </form>
  )
}
