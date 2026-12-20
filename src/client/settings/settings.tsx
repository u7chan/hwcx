import { useRef, useState } from 'hono/jsx'
import type { McpServer } from '../../shared/mcp'
import { DialogForm, DialogFrame, showDialog } from '../dialog'
import { ModeSwitch } from '../mode-switch'
import { ToggleSwitch } from '../toggle-switch'
import { CoreStatus } from '../core/core-status'
import { logout } from '../auth/auth-store'
import { InfoHint } from '../projects/info-hint'
import { slideMenu } from '../projects/slide-menu'
import { StrokeIcon } from '../projects/stroke-icon'
import {
  autoInterrupt,
  setAutoInterrupt,
  setShowToolCalls,
  setUsageDisplay,
  showToolCalls,
  usageDisplay,
  type UsageDisplay,
} from './display-store'
import { McpRow, McpSubpage, McpToolsSubpage } from './mcp'
import { openMcp } from './mcp-store'
import { SelfRestartForm, SelfRestartRow } from './self-restart'
import { setSettingsOpen, startSelfRestartDraft } from './self-restart-store'
import { autoStartAgents, savingAutoStart, setAutoStartAgents } from './startup-store'
import { setTheme, theme, themes } from './theme-store'
import './settings.css'

const gearIconPath =
  'M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0'

const infoIconPath = 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 11v5M12 8h.01'

const usageDisplays: [UsageDisplay, string][] = [
  ['hidden', '非表示'],
  ['used', '使った量'],
  ['remaining', '残り'],
]

function ThreeChoices<T extends string>({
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

type SettingsPage = 'top' | 'restart' | 'mcp' | 'tools'

export function Settings() {
  const dialog = useRef<HTMLDialogElement>(null)
  const [page, setPage] = useState<SettingsPage>('top')
  const [selectedServer, setSelectedServer] = useState<McpServer | null>(null)

  return (
    <span class="dialog-group">
      <button
        type="button"
        class="project-action"
        onClick={() => {
          setPage('top')
          setSelectedServer(null)
          setSettingsOpen(true)
          showDialog(dialog.current)
        }}
      >
        <StrokeIcon path={gearIconPath} size={22} />
      </button>
      <DialogFrame
        dialogRef={dialog}
        closesOnOutsideTap={page !== 'restart'}
        onClose={() => setSettingsOpen(false)}
      >
        <DialogForm title="設定" footerNote={<CoreStatus />} coveredBySubpage={page !== 'top'}>
          <div class="settings-group">
            <span>テーマ</span>
            <ThreeChoices value={theme.value} options={themes} onChange={setTheme} />
          </div>
          <div class="settings-group">
            <span>利用枠</span>
            <ThreeChoices
              value={usageDisplay.value}
              options={usageDisplays}
              onChange={setUsageDisplay}
            />
          </div>
          <div class="settings-group">
            <div class="settings-label">
              <span>作業中に送ったとき</span>
              <InfoHint
                details={() => (
                  <span>
                    「中断して送る」を選んだとき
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
                [false, '待つ'],
                [true, '中断して送る'],
              ]}
              onChange={setAutoInterrupt}
            />
          </div>
          <ToggleSwitch
            label="実行したコマンドを表示"
            on={showToolCalls.value}
            onChange={setShowToolCalls}
          />
          <ToggleSwitch
            label="起動時にエージェントを自動起動"
            on={autoStartAgents.value === true}
            disabled={autoStartAgents.value === null || savingAutoStart.value}
            onChange={(on) => void setAutoStartAgents(on)}
          />
          <McpRow
            onOpen={() => {
              openMcp()
              slideMenu(dialog.current!, 'submenu', () => setPage('mcp'))
            }}
          />
          <SelfRestartRow
            onOpen={() => {
              startSelfRestartDraft()
              slideMenu(dialog.current!, 'submenu', () => setPage('restart'))
            }}
          />
          <button type="button" class="logout" onClick={logout}>
            ログアウト
          </button>
        </DialogForm>
        {page === 'restart' && (
          <SelfRestartForm
            onBack={() => slideMenu(dialog.current!, 'parent', () => setPage('top'))}
          />
        )}
        {page === 'mcp' && (
          <McpSubpage
            key="mcp"
            onBack={() => slideMenu(dialog.current!, 'parent', () => setPage('top'))}
            onSelectServer={(server) => {
              setSelectedServer(server)
              slideMenu(dialog.current!, 'submenu', () => setPage('tools'))
            }}
          />
        )}
        {page === 'tools' && selectedServer && (
          <McpToolsSubpage
            key="tools"
            server={selectedServer}
            onBack={() => slideMenu(dialog.current!, 'parent', () => setPage('mcp'))}
          />
        )}
      </DialogFrame>
    </span>
  )
}
