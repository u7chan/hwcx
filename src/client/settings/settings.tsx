import { useRef } from 'hono/jsx'
import { Dialog, showDialog } from '../dialog'
import { ModeSwitch, onOff, type ModeOption } from '../mode-switch'
import { CoreStatus } from '../core/core-status'
import { logout } from '../auth/auth-store'
import { InfoHint } from '../projects/info-hint'
import { StrokeIcon } from '../projects/stroke-icon'
import type { UsageDirection } from '../usage/usage-view'
import {
  autoInterrupt,
  setAutoInterrupt,
  setShowToolCalls,
  setShowUsage,
  setUsageDirection,
  showToolCalls,
  showUsage,
  usageDirection,
} from './display-store'
import { setTheme, theme, themes } from './theme-store'
import './settings.css'

const gearIconPath =
  'M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0'

const infoIconPath = 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 11v5M12 8h.01'

const usageDirections: ModeOption<UsageDirection>[] = [
  ['used', '使った量'],
  ['remaining', '残り'],
]

export function Settings() {
  const dialog = useRef<HTMLDialogElement>(null)

  return (
    <span class="dialog-group">
      <button type="button" class="project-action" onClick={() => showDialog(dialog.current)}>
        <StrokeIcon path={gearIconPath} size={22} />
      </button>
      <Dialog dialogRef={dialog} title="設定" footerNote={<CoreStatus />} closesOnOutsideTap>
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
        <div class="settings-group">
          <span>ツールコールを表示</span>
          <ModeSwitch value={showToolCalls.value} options={onOff} onChange={setShowToolCalls} />
        </div>
        <div class="settings-group">
          <div class="settings-label">
            <span>追加メッセージの割り込み</span>
            <InfoHint
              details={() => (
                <span>
                  「自動」で作業中に追加送信したとき
                  <br />
                  ・Claude Code / Antigravity: 作業を中断して送信
                  <br />
                  ・Codex: 中断せずそのまま受け取る
                </span>
              )}
            >
              {() => <StrokeIcon path={infoIconPath} size={18} />}
            </InfoHint>
          </div>
          <ModeSwitch
            value={autoInterrupt.value}
            options={[
              [false, '手動'],
              [true, '自動'],
            ]}
            onChange={setAutoInterrupt}
          />
        </div>
        <div class="settings-group">
          <span>利用枠を表示</span>
          <ModeSwitch value={showUsage.value} options={onOff} onChange={setShowUsage} />
        </div>
        <div class="settings-group">
          <span>利用枠の向き</span>
          <ModeSwitch
            value={usageDirection.value}
            options={usageDirections}
            disabled={!showUsage.value}
            onChange={setUsageDirection}
          />
        </div>
        <button type="button" class="logout" onClick={logout}>
          ログアウト
        </button>
      </Dialog>
    </span>
  )
}
