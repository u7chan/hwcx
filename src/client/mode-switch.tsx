import './mode-switch.css'

export type ModeOption<T> = [value: T, label: string, disabled?: boolean]

export const onOff: ModeOption<boolean>[] = [
  [true, 'ON'],
  [false, 'OFF'],
]

export function ModeSwitch<T extends string | boolean>({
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
