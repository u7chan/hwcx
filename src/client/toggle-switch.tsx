import type { Child } from 'hono/jsx'
import './toggle-switch.css'

export function ToggleSwitch({
  label,
  on,
  disabled,
  onChange,
}: {
  label: Child
  on: boolean
  disabled?: boolean
  onChange: (on: boolean) => void
}) {
  return (
    <button
      type="button"
      class="toggle-switch"
      aria-pressed={on ? 'true' : 'false'}
      disabled={disabled}
      onClick={() => onChange(!on)}
    >
      {label}
      <span class="toggle-track" />
    </button>
  )
}
