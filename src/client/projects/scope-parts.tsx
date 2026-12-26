import type { Selection } from './folder-selection'
import { StrokeIcon, checkIconPath } from './stroke-icon'

export function SubpageTitle({ title, onBack }: { title: string; onBack: () => void }) {
  return (
    <strong>
      <button type="button" class="dialog-back" onClick={onBack}>
        <StrokeIcon path="m15 18-6-6 6-6" />
        {title}
      </button>
    </strong>
  )
}

export function CheckMark({ selection }: { selection: Selection }) {
  return (
    <span class="scope-check" data-selection={selection}>
      {selection !== 'none' && (
        <StrokeIcon
          path={selection === 'all' ? checkIconPath : 'M5 12h14'}
          size={16}
          strokeWidth={3}
        />
      )}
    </span>
  )
}
