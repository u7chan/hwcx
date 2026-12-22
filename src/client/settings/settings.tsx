import { useRef, useState } from 'hono/jsx'
import type { McpServer, RemoteMcpServer } from '../../shared/mcp'
import { DialogForm, DialogFrame, showDialog } from '../dialog'
import { ModeSwitch } from '../mode-switch'
import { ToggleSwitch } from '../toggle-switch'
import { logout } from '../auth/auth-store'
import { InfoHint } from '../projects/info-hint'
import { agentIconPath } from '../projects/projects-store'
import { slideMenu } from '../projects/slide-menu'
import { StrokeIcon, bellIconPath, infoIconPath, terminalIconPath } from '../projects/stroke-icon'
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
import { RemoteMcpDetailSubpage, RemoteMcpSubpage } from './remote-mcp'
import { loadRemoteMcp } from './remote-mcp-store'
import {
  canReceiveNotifications,
  notificationsOn,
  savingNotifications,
  setNotifications,
} from './notifications-store'
import { loadRuntime } from './runtime-store'
import { RuntimeRow, RuntimeSubpage } from './runtime'
import { SelfRestartForm, SelfRestartRow } from './self-restart'
import { setSettingsOpen, startSelfRestartDraft } from './self-restart-store'
import { autoStartAgents, savingAutoStart, setAutoStartAgents } from './startup-store'
import { SystemPromptForm, SystemPromptRow } from './system-prompt'
import { startSystemPromptDraft } from './system-prompt-store'
import { setTheme, theme, themes } from './theme-store'
import { customTitle, defaultTitle, maxTitleLength, setCustomTitle } from './title-store'
import './settings.css'

const gearIconPath =
  'M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0'

const themeIconPath =
  'M12 8a2.83 2.83 0 0 0 4 4 4 4 0 1 1-4-4M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41'

const titleIconPath = 'M4 7V4h16v3M9 20h6M12 4v16'

const usageIconPath = 'M12 14l4-4M3.34 19a10 10 0 1 1 17.32 0'

const sendIconPath = 'M22 2 11 13M22 2 15 22 11 13 2 9Z'

const logoutIconPath = 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9'

const usageDisplays: [UsageDisplay, string][] = [
  ['hidden', '非表示'],
  ['remaining', '残り'],
  ['used', '使った量'],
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

function NotificationsRow() {
  if (canReceiveNotifications)
    return (
      <ToggleSwitch
        label={
          <span class="settings-label">
            <StrokeIcon path={bellIconPath} size={18} />
            <span>この端末に通知</span>
          </span>
        }
        on={notificationsOn.value === true}
        disabled={notificationsOn.value === null || savingNotifications.value}
        onChange={(on) => void setNotifications(on)}
      />
    )
  return (
    <div class="settings-label unavailable-notifications">
      <StrokeIcon path={bellIconPath} size={18} />
      <span>この端末に通知</span>
      <InfoHint
        details={() => (
          <span>
            HTTPS で開くと使えます
            <br />
            iPhone と iPad では、さらにホーム画面に追加したアプリから開いてください
          </span>
        )}
      >
        {() => <StrokeIcon path={infoIconPath} size={18} />}
      </InfoHint>
      <span class="settings-link-note">使えません</span>
    </div>
  )
}

type SettingsPage =
  | 'top'
  | 'system-prompt'
  | 'restart'
  | 'mcp'
  | 'tools'
  | 'remote-mcp'
  | 'remote-mcp-detail'
  | 'runtime'

export function Settings() {
  const dialog = useRef<HTMLDialogElement>(null)
  const [page, setPage] = useState<SettingsPage>('top')
  const [selectedServer, setSelectedServer] = useState<McpServer | null>(null)
  const [selectedRemote, setSelectedRemote] = useState<RemoteMcpServer | null>(null)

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
        className="settings-dialog"
        closesOnOutsideTap={page !== 'restart' && page !== 'system-prompt'}
        onClose={() => setSettingsOpen(false)}
      >
        <DialogForm title="設定" coveredBySubpage={page !== 'top'}>
          <div class="settings-group">
            <div class="settings-label">
              <StrokeIcon path={themeIconPath} size={18} />
              <span>テーマ</span>
            </div>
            <ThreeChoices value={theme.value} options={themes} onChange={setTheme} />
          </div>
          <label class="settings-group">
            <span class="settings-label">
              <StrokeIcon path={titleIconPath} size={18} />
              <span>タイトル</span>
            </span>
            <span class="title-input">
              <input
                value={customTitle.value}
                maxLength={maxTitleLength}
                placeholder={defaultTitle}
                autoComplete="off"
                onInput={(event) => setCustomTitle((event.target as HTMLInputElement).value)}
              />
              {customTitle.value && (
                <button
                  type="button"
                  onPointerDown={(event) => event.preventDefault()}
                  onClick={() => setCustomTitle('')}
                >
                  <StrokeIcon path="M6 6l12 12M18 6 6 18" size={18} />
                </button>
              )}
            </span>
          </label>
          <div class="settings-group">
            <div class="settings-label">
              <StrokeIcon path={usageIconPath} size={18} />
              <span>利用枠</span>
            </div>
            <ThreeChoices
              value={usageDisplay.value}
              options={usageDisplays}
              onChange={setUsageDisplay}
            />
          </div>
          <div class="settings-group">
            <div class="settings-label">
              <StrokeIcon path={sendIconPath} size={18} />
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
          <NotificationsRow />
          <ToggleSwitch
            label={
              <span class="settings-label">
                <StrokeIcon path={terminalIconPath} size={18} />
                <span>実行したコマンドと MCP を表示</span>
              </span>
            }
            on={showToolCalls.value}
            onChange={setShowToolCalls}
          />
          <ToggleSwitch
            label={
              <span class="settings-label">
                <StrokeIcon path={agentIconPath} size={18} />
                <span>起動時にエージェントを自動起動</span>
              </span>
            }
            on={autoStartAgents.value === true}
            disabled={autoStartAgents.value === null || savingAutoStart.value}
            onChange={(on) => void setAutoStartAgents(on)}
          />
          <SystemPromptRow
            onOpen={async () => {
              await startSystemPromptDraft()
              slideMenu(dialog.current!, 'submenu', () => setPage('system-prompt'))
            }}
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
          <RuntimeRow
            onOpen={() => {
              void loadRuntime()
              slideMenu(dialog.current!, 'submenu', () => setPage('runtime'))
            }}
          />
          <button type="button" class="logout" onClick={logout}>
            <StrokeIcon path={logoutIconPath} size={18} />
            ログアウト
          </button>
        </DialogForm>
        {page === 'system-prompt' && (
          <SystemPromptForm
            onBack={() => slideMenu(dialog.current!, 'parent', () => setPage('top'))}
          />
        )}
        {page === 'restart' && (
          <SelfRestartForm
            onBack={() => slideMenu(dialog.current!, 'parent', () => setPage('top'))}
            onRestarted={() => dialog.current?.close()}
          />
        )}
        {page === 'runtime' && (
          <RuntimeSubpage
            onBack={() => slideMenu(dialog.current!, 'parent', () => setPage('top'))}
          />
        )}
        {page === 'mcp' && (
          <McpSubpage
            key="mcp"
            onBack={() => slideMenu(dialog.current!, 'parent', () => setPage('top'))}
            onOpenRemote={() => {
              void loadRemoteMcp()
              slideMenu(dialog.current!, 'submenu', () => setPage('remote-mcp'))
            }}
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
        {page === 'remote-mcp' && (
          <RemoteMcpSubpage
            key="remote-mcp"
            onBack={() => slideMenu(dialog.current!, 'parent', () => setPage('mcp'))}
            onClose={() => dialog.current?.close()}
            onSelect={(server) => {
              setSelectedRemote(server)
              slideMenu(dialog.current!, 'submenu', () => setPage('remote-mcp-detail'))
            }}
          />
        )}
        {page === 'remote-mcp-detail' && selectedRemote && (
          <RemoteMcpDetailSubpage
            key="remote-mcp-detail"
            server={selectedRemote}
            onBack={() => slideMenu(dialog.current!, 'parent', () => setPage('remote-mcp'))}
          />
        )}
      </DialogFrame>
    </span>
  )
}
