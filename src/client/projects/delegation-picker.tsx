import type { DelegationPrompt } from '../../shared/delegation'
import { DelegationIcon } from './delegation-icon'
import { StrokeIcon, checkIconPath } from './stroke-icon'

const withoutPromptIconPath = 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM5.6 5.6l12.8 12.8'

export function DelegationPickerRow({
  prompt,
  disabled,
  onOpen,
}: {
  prompt?: DelegationPrompt
  disabled: boolean
  onOpen: () => void
}) {
  return (
    <button type="button" class="picker-row" disabled={disabled} onClick={onOpen}>
      <span class="picker-label">依頼</span>
      {prompt && <DelegationIcon name={prompt.icon} size={18} />}
      <span class="picker-selection">{prompt?.name ?? '依頼なし'}</span>
      <StrokeIcon path="m9 18 6-6-6-6" size={16} />
    </button>
  )
}

export function DelegationPickerSubpage({
  prompts,
  selected,
  onSelect,
  onBack,
}: {
  prompts: DelegationPrompt[]
  selected?: DelegationPrompt
  onSelect: (prompt?: DelegationPrompt) => void
  onBack: () => void
}) {
  return (
    <form class="dialog-subpage delegation-picker">
      <strong>
        <button type="button" class="dialog-back" onClick={onBack}>
          <StrokeIcon path="m15 18-6-6 6-6" />
          依頼
        </button>
      </strong>
      <div class="dialog-body">
        {prompts.map((prompt) => (
          <button
            key={prompt.id}
            type="button"
            aria-pressed={prompt === selected ? 'true' : 'false'}
            onClick={() => onSelect(prompt)}
          >
            <DelegationIcon name={prompt.icon} />
            <span class="delegation-option">
              <span>{prompt.name}</span>
              <small>{prompt.text}</small>
            </span>
            {prompt === selected && <StrokeIcon path={checkIconPath} size={18} />}
          </button>
        ))}
        <button
          type="button"
          aria-pressed={selected ? 'false' : 'true'}
          onClick={() => onSelect(undefined)}
        >
          <StrokeIcon path={withoutPromptIconPath} size={20} />
          <span class="delegation-option">
            <span>依頼なし</span>
            <small>エージェントを追加して会話を開く</small>
          </span>
          {!selected && <StrokeIcon path={checkIconPath} size={18} />}
        </button>
      </div>
    </form>
  )
}
