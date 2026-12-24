export function ThreeChoices<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T
  options: readonly (readonly [value: T, label: string])[]
  onChange: (value: T) => void
}) {
  return (
    <div class="project-modes three-choices mode-switch" role="group">
      {options.map(([option, label]) => (
        <button
          type="button"
          key={option}
          aria-pressed={value === option ? 'true' : 'false'}
          onClick={() => onChange(option)}
        >
          {label}
        </button>
      ))}
    </div>
  )
}
