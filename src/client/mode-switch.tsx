import type { Child } from 'hono/jsx'
import './mode-switch.css'

type ModeOption<T> = [value: T, label: Child, disabled?: boolean]

export function ModeSwitch<T extends string | number | boolean>({
  look = 'project-modes',
  value,
  options,
  disabled = false,
  onChange,
}: {
  look?: 'project-modes' | 'view-switch'
  value: T
  options: ModeOption<T>[]
  disabled?: boolean
  onChange: (value: T) => void
}) {
  return (
    <div class={look + ' mode-switch'} role="group">
      {options.map(([option, label, optionDisabled = false]) => (
        <button
          key={String(option)}
          type="button"
          aria-pressed={value === option ? 'true' : 'false'}
          disabled={disabled || optionDisabled}
          onClick={() => onChange(option)}
        >
          {label}
        </button>
      ))}
    </div>
  )
}
