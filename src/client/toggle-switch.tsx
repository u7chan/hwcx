import './toggle-switch.css'

export function ToggleSwitch({
  label,
  on,
  onChange,
}: {
  label: string
  on: boolean
  onChange: (on: boolean) => void
}) {
  return (
    <button
      type="button"
      class="toggle-switch"
      aria-pressed={on ? 'true' : 'false'}
      onClick={() => onChange(!on)}
    >
      {label}
      <span class="toggle-track" />
    </button>
  )
}
