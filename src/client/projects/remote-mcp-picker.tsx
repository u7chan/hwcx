import { remoteMcpServers } from '../settings/remote-mcp-store'
import { ToggleSwitch } from '../toggle-switch'
import { StrokeIcon } from './stroke-icon'

export function RemoteMcpPickerRow({
  selectedNames,
  disabled,
  onOpen,
}: {
  selectedNames: string[]
  disabled: boolean
  onOpen: () => void
}) {
  const [firstName = 'なし', ...others] = selectedNames
  return (
    <button
      type="button"
      class="settings-link remote-mcp-picker-row"
      disabled={disabled}
      onClick={onOpen}
    >
      <span class="settings-label">使う MCP</span>
      <span class="settings-link-note">
        {others.length ? `${selectedNames.length}件選択` : firstName}
      </span>
      <StrokeIcon path="m9 18 6-6-6-6" size={16} />
    </button>
  )
}

export function RemoteMcpPickerSubpage({
  selectedNames,
  onChange,
  onBack,
}: {
  selectedNames: string[]
  onChange: (names: string[]) => void
  onBack: () => void
}) {
  return (
    <form class="dialog-subpage mcp-subpage remote-mcp-picker-subpage">
      <strong class="mcp-header">
        <button type="button" class="dialog-back" onClick={onBack}>
          <StrokeIcon path="m15 18-6-6 6-6" />
          使う MCP
        </button>
      </strong>
      <div class="dialog-body">
        <small class="mcp-note">CLI 側で有効にした MCP は、ここで選ばなくても使えます</small>
        {remoteMcpServers.value?.map(({ name, url }) => (
          <ToggleSwitch
            key={name}
            label={
              <span class="mcp-server-body">
                <span class="mcp-server-name">{name}</span>
                <span class="mcp-server-url">{url}</span>
              </span>
            }
            on={selectedNames.includes(name)}
            onChange={(on) =>
              onChange(
                on
                  ? [...selectedNames, name]
                  : selectedNames.filter((selected) => selected !== name),
              )
            }
          />
        ))}
      </div>
      <footer>
        <button type="button" onClick={onBack}>
          完了
        </button>
      </footer>
    </form>
  )
}
