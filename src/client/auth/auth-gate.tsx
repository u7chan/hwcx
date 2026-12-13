import type { Child } from 'hono/jsx'
import { authenticated, authError, login } from './auth-store'

export function AuthGate({ children }: { children: Child }) {
  if (authenticated.value === null) return null
  if (authenticated.value) return <>{children}</>
  return (
    <form
      class="login"
      onSubmit={(event) => {
        event.preventDefault()
        const form = event.currentTarget as HTMLFormElement
        void login(String(new FormData(form).get('pin')))
        form.reset()
      }}
    >
      <h1>orc</h1>
      <label for="pin">PIN（6桁）</label>
      <input
        id="pin"
        name="pin"
        type="password"
        inputMode="numeric"
        pattern="[0-9]{6}"
        maxLength={6}
        required
        autoComplete="current-password"
      />
      <button type="submit">ログイン</button>
      <p role="alert">{authError.value}</p>
    </form>
  )
}
