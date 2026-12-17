import { Logo } from '../logo'
import { type Child, useState } from 'hono/jsx'
import {
  authenticated,
  authError,
  clearPinError,
  registered,
  submitPin,
  wrongPin,
} from './auth-store'

export function AuthGate({ children }: { children: Child }) {
  const [length, setLength] = useState(0)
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
        setLength(0)
      }}
    >
      <Logo />
      <label for="pin">{registered.value ? 'PIN（6桁）' : '新しいPIN（6桁）'}</label>
      <div class="pin-input" data-wrong={String(wrongPin.value)}>
        <input
          id="pin"
          name="pin"
          type="password"
          inputMode="numeric"
          pattern="[0-9]{6}"
          maxLength={6}
          required
          autoComplete={registered.value ? 'current-password' : 'new-password'}
          onInput={(event) => {
            clearPinError()
            const input = event.currentTarget as HTMLInputElement
            input.value = input.value.replace(/[^0-9]/g, '')
            setLength(input.value.length)
          }}
          onClick={(event) => {
            const input = event.currentTarget as HTMLInputElement
            input.setSelectionRange(input.value.length, input.value.length)
          }}
        />
        {Array.from({ length: 6 }, (_, index) => (
          <span
            key={index}
            class={index === Math.min(length, 5) ? 'current' : ''}
            data-filled={String(index < length)}
          />
        ))}
      </div>
      <button type="submit">{registered.value ? 'ログイン' : 'PINを登録'}</button>
      <p role="alert">{authError.value}</p>
    </form>
  )
}
