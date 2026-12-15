import { useRef } from 'hono/jsx'
import { Dialog } from '../dialog'
import { CoreStatus } from '../core/core-status'
import { logout } from '../auth/auth-store'
import { StrokeIcon } from '../projects/stroke-icon'
import type { UsageDirection } from '../usage/usage-view'
import {
  setShowToolCalls,
  setShowUsage,
  setUsageDirection,
  showToolCalls,
  showUsage,
  usageDirection,
} from './display-store'
import { setTheme, theme, themes } from './theme-store'

const gearIconPath =
  'M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0'

const onOff: [boolean, string][] = [
  [true, 'ON'],
  [false, 'OFF'],
]
const usageDirections: [UsageDirection, string][] = [
  ['used', '使った量'],
  ['remaining', '残り'],
]

function ModeSwitch<T extends string | boolean>({
  label,
  value,
  options,
  disabled = false,
  onChange,
}: {
  label: string
  value: T
  options: [T, string][]
  disabled?: boolean
  onChange: (value: T) => void
}) {
  return (
    <div class="settings-group">
      <span>{label}</span>
      <div class="project-modes mode-switch" role="group">
        {options.map(([option, optionLabel]) => (
          <button
            type="button"
            key={String(option)}
            aria-pressed={value === option ? 'true' : 'false'}
            disabled={disabled}
            onClick={() => onChange(option)}
          >
            {optionLabel}
          </button>
        ))}
      </div>
    </div>
  )
}

export function Settings() {
  const dialog = useRef<HTMLDialogElement>(null)

  return (
    <>
      <button type="button" class="project-action" onClick={() => dialog.current?.showModal()}>
        <StrokeIcon path={gearIconPath} size={22} />
      </button>
      <Dialog dialogRef={dialog} title="設定" closesOnOutsideTap>
        <div class="settings-group">
          <span>テーマ</span>
          <div class="theme-options" role="group">
            {themes.map(([value, label]) => (
              <button
                type="button"
                key={value}
                aria-pressed={theme.value === value ? 'true' : 'false'}
                onClick={() => setTheme(value)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <ModeSwitch
          label="ツールコールを表示"
          value={showToolCalls.value}
          options={onOff}
          onChange={setShowToolCalls}
        />
        <ModeSwitch
          label="利用枠を表示"
          value={showUsage.value}
          options={onOff}
          onChange={setShowUsage}
        />
        <ModeSwitch
          label="利用枠の向き"
          value={usageDirection.value}
          options={usageDirections}
          disabled={!showUsage.value}
          onChange={setUsageDirection}
        />
        <button type="button" class="logout" onClick={logout}>
          ログアウト
        </button>
        <CoreStatus />
      </Dialog>
    </>
  )
}
