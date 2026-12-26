import type { Child } from 'hono/jsx'
import { useEffect, useRef } from 'hono/jsx'
import { DialogFrame, showDialog } from '../dialog'
import { ModeSwitch } from '../mode-switch'
import { ToggleSwitch } from '../toggle-switch'
import { logout } from '../auth/auth-store'
import { InfoHint } from '../projects/info-hint'
import { confirmingLeave } from '../projects/navigation-store'
import { agentIconPath } from '../projects/projects-store'
import {
  StrokeIcon,
  bellIconPath,
  boxIconPath,
  infoIconPath,
  keyIconPath,
  refreshIconPath,
  remoteIconPath,
  systemPromptIconPath,
  terminalIconPath,
} from '../projects/stroke-icon'
import { pageRevision } from '../core/revision-store'
import { maxTitleLength, type UsageDisplay } from '../../shared/app-settings'
import { isolatedProviders } from '../../shared/isolation'
import { AccessLogPage, AccessLogsPage, ToolCallPage } from './access-log'
import { appSettings, changeAppSettings, defaultTitle } from './app-settings-store'
import { CompactionPage, CompactionRow } from './compaction'
import { DelegationPromptPage, DelegationPromptsPage } from './delegation-prompts'
import { DockerCacheRow } from './docker-cache'
import { EnvironmentPage } from './environment'
import { ChatGptLoginPage } from './chatgpt-login'
import { IsolationPage, IsolationTokenPage } from './isolation'
import { isolationSettings } from './isolation-store'
import { CliMcpPage, McpToolsPage } from './mcp'
import { NotificationKindsPage, NotificationKindsRow } from './notifications'
import {
  canReceiveNotifications,
  notificationsOn,
  savingNotifications,
  setNotifications,
} from './notifications-store'
import { PalettePage } from './palette'
import { RegisteredMcpDetailPage, RegisteredMcpPage } from './remote-mcp'
import { RuntimePage } from './runtime'
import { RestartButton, SelfRestartFailure, SelfRestartPage } from './self-restart'
import { selfRestartFailure, selfRestartSettings } from './self-restart-store'
import {
  ChoiceRow,
  SettingsGroup,
  SettingsLabel,
  SettingsLayout,
  SettingsLink,
  forgetSettingsPosition,
} from './settings-layout'
import { discardAndLeave, saveAndLeave } from './settings-page-loader'
import {
  openSettings,
  openSettingsPage,
  settingsPage,
  stayOnSettingsPage,
  type SettingsPage,
} from './settings-page-store'
import { SystemPromptPage } from './system-prompt'
import { systemPrompt } from './system-prompt-store'
import { palette, palettes, setTheme, theme, themes } from './theme-store'
import { ThreeChoices } from './three-choices'
import './settings.css'
import './palette.css'

const gearIconPath =
  'M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0'

const themeIconPath =
  'M12 8a2.83 2.83 0 0 0 4 4 4 4 0 1 1-4-4M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41'

const paletteIconPath =
  'M12 22a10 10 0 1 1 10-10c0 2.2-1.8 3.5-4 3.5h-2.2a1.8 1.8 0 0 0-1.4 2.9 2 2 0 0 1-2.4 3.6M7.5 12.5h.01M9.5 8h.01M14.5 7.5h.01M17.5 11h.01'

const titleIconPath = 'M4 7V4h16v3M9 20h6M12 4v16'

const usageIconPath = 'M12 14l4-4M3.34 19a10 10 0 1 1 17.32 0'

const hostLoadIconPath =
  'M6 4h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM9 9h6v6H9ZM15 2v2M15 20v2M2 15h2M2 9h2M20 15h2M20 9h2M9 2v2M9 20v2'

const sendIconPath = 'M22 2 11 13M22 2 15 22 11 13 2 9Z'

const logoutIconPath = 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9'

const mcpIconPath = 'M12 22v-5M9 8V2M15 8V2M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z'

const delegationIconPath =
  'M9 3h6v4H9ZM9 5H6a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1h-3M9 12h6M9 16h4'

const runtimeIconPath =
  'M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v3H4ZM4 9v9a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9M8 14h.01M12 14h4'

const usageDisplays: [UsageDisplay, string][] = [
  ['hidden', '非表示'],
  ['remaining', '残り'],
  ['used', '使った量'],
]

function TitleRow() {
  const { title } = appSettings.value
  return (
    <label class="settings-row settings-choice">
      <SettingsLabel icon={titleIconPath}>タイトル</SettingsLabel>
      <span class="title-input">
        <input
          value={title}
          maxLength={maxTitleLength}
          placeholder={defaultTitle}
          autoComplete="off"
          onInput={(event) =>
            changeAppSettings({ title: (event.target as HTMLInputElement).value })
          }
        />
        {title && (
          <button
            type="button"
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => changeAppSettings({ title: '' })}
          >
            <StrokeIcon path="M6 6l12 12M18 6 6 18" size={18} />
          </button>
        )}
      </span>
    </label>
  )
}

function NotificationsRow() {
  if (canReceiveNotifications)
    return (
      <>
        <ToggleSwitch
          label={<SettingsLabel icon={bellIconPath}>通知</SettingsLabel>}
          on={notificationsOn.value === true}
          disabled={notificationsOn.value === null || savingNotifications.value}
          onChange={(on) => void setNotifications(on)}
        />
        {notificationsOn.value && <NotificationKindsRow />}
      </>
    )
  return (
    <div class="settings-row">
      <SettingsLabel icon={bellIconPath}>通知</SettingsLabel>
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
      <span class="settings-row-note">使えません</span>
    </div>
  )
}

function selfRestartNote() {
  if (selfRestartFailure.value) return '再起動に失敗'
  const settings = selfRestartSettings.value
  if (!settings) return
  if (!settings.command) return '未設定'
  return settings.afterPull ? 'プル後に自動' : '手動のみ'
}

function TopPage() {
  const settings = appSettings.value
  const prompt = systemPrompt.value?.text
  return (
    <SettingsLayout page="top" title="設定">
      <SettingsGroup title="表示">
        <TitleRow />
        <ChoiceRow icon={themeIconPath} label="テーマ">
          <ThreeChoices value={theme.value} options={themes} onChange={setTheme} />
        </ChoiceRow>
        <SettingsLink
          icon={paletteIconPath}
          label="配色"
          note={palettes.find(([value]) => value === palette.value)?.[1]}
          onOpen={() => openSettingsPage('palette')}
        />
        <ChoiceRow icon={usageIconPath} label="利用枠">
          <ThreeChoices
            value={settings.usageDisplay}
            options={usageDisplays}
            onChange={(usageDisplay) => changeAppSettings({ usageDisplay })}
          />
        </ChoiceRow>
        <ToggleSwitch
          label={<SettingsLabel icon={hostLoadIconPath}>サーバーの負荷</SettingsLabel>}
          on={settings.showHostLoad}
          onChange={(showHostLoad) => changeAppSettings({ showHostLoad })}
        />
        <ToggleSwitch
          label={
            <SettingsLabel icon={terminalIconPath}>実行したコマンドと MCP を表示</SettingsLabel>
          }
          on={settings.showToolCalls}
          onChange={(showToolCalls) => changeAppSettings({ showToolCalls })}
        />
      </SettingsGroup>
      <SettingsGroup title="エージェント">
        <ChoiceRow
          icon={sendIconPath}
          label="作業中に送ったとき"
          hint={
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
          }
        >
          <ModeSwitch
            value={settings.autoInterrupt}
            options={[
              [false, '待つ'],
              [true, '中断して送る'],
            ]}
            onChange={(autoInterrupt) => changeAppSettings({ autoInterrupt })}
          />
        </ChoiceRow>
        <ToggleSwitch
          label={<SettingsLabel icon={agentIconPath}>起動時に自動起動</SettingsLabel>}
          on={settings.autoStartAgents}
          onChange={(autoStartAgents) => changeAppSettings({ autoStartAgents })}
        />
        <CompactionRow />
        <SettingsLink
          icon={systemPromptIconPath}
          label="システムプロンプト"
          note={prompt === undefined ? undefined : prompt ? '設定済み' : '未設定'}
          onOpen={() => openSettingsPage('system-prompt')}
        />
        <SettingsLink
          icon={keyIconPath}
          label="環境変数"
          onOpen={() => openSettingsPage('environment')}
        />
        <SettingsLink
          icon={boxIconPath}
          label="隔離モード"
          note={
            isolationSettings.value
              ? isolatedProviders.some((id) => isolationSettings.value?.[id].enabled)
                ? 'オン'
                : 'オフ'
              : undefined
          }
          onOpen={() => openSettingsPage('isolation')}
        />
        <SettingsLink
          icon={delegationIconPath}
          label="エージェントへの依頼"
          onOpen={() => openSettingsPage('delegation-prompts')}
        />
        <SettingsLink
          icon={mcpIconPath}
          label="CLI の MCP"
          onOpen={() => openSettingsPage('cli-mcp')}
        />
        <SettingsLink
          icon={remoteIconPath}
          label="HWCX に登録した MCP"
          onOpen={() => openSettingsPage('registered-mcp')}
        />
      </SettingsGroup>
      <SettingsGroup title="この端末">
        <NotificationsRow />
      </SettingsGroup>
      <SettingsGroup title="サーバー">
        {selfRestartSettings.value && (
          <SettingsLink
            icon={refreshIconPath}
            label="再起動の設定"
            note={selfRestartNote()}
            failed={!!selfRestartFailure.value}
            onOpen={() => openSettingsPage('restart')}
          />
        )}
        <DockerCacheRow />
        <SettingsLink
          icon={runtimeIconPath}
          label="実行環境"
          note={`HWCX ${pageRevision}`}
          onOpen={() => openSettingsPage('runtime')}
        />
      </SettingsGroup>
      <SelfRestartFailure />
      <div class="settings-commands">
        {selfRestartSettings.value && <RestartButton />}
        <button type="button" class="danger" onClick={logout}>
          <StrokeIcon path={logoutIconPath} size={18} />
          ログアウト
        </button>
      </div>
    </SettingsLayout>
  )
}

function LeaveDialog() {
  const dialog = useRef<HTMLDialogElement>(null)
  const confirming = confirmingLeave.value
  useEffect(() => {
    if (!dialog.current) return
    dialog.current.returnValue = ''
    if (confirming) showDialog(dialog.current)
    else dialog.current.close()
  }, [confirming])

  return (
    <DialogFrame
      dialogRef={dialog}
      onClose={() => {
        if (!confirmingLeave.value) return
        const choice = dialog.current?.returnValue
        if (choice === 'save') void saveAndLeave()
        else if (choice === 'discard') discardAndLeave()
        else stayOnSettingsPage()
      }}
    >
      <form method="dialog" class="leave-dialog">
        <strong>変更を保存しますか？</strong>
        <footer>
          <button value="discard" class="discard">
            破棄
          </button>
          <button value="stay">編集に戻る</button>
          <button value="save" autofocus>
            保存
          </button>
        </footer>
      </form>
    </DialogFrame>
  )
}

export function SettingsButton() {
  return (
    <span class="dialog-group">
      <button
        type="button"
        class="project-action settings-button"
        aria-pressed={settingsPage.value ? 'true' : 'false'}
        onClick={openSettings}
      >
        <StrokeIcon path={gearIconPath} size={22} />
      </button>
    </span>
  )
}

const pages: Record<SettingsPage, () => Child> = {
  top: TopPage,
  compaction: CompactionPage,
  'system-prompt': SystemPromptPage,
  environment: EnvironmentPage,
  isolation: IsolationPage,
  'isolation/token': IsolationTokenPage,
  'isolation/chatgpt': ChatGptLoginPage,
  'isolation/log': AccessLogsPage,
  'isolation/log/detail': AccessLogPage,
  'isolation/log/detail/call': ToolCallPage,
  'delegation-prompts': DelegationPromptsPage,
  'delegation-prompts/edit': DelegationPromptPage,
  'cli-mcp': CliMcpPage,
  'cli-mcp/tools': McpToolsPage,
  'registered-mcp': RegisteredMcpPage,
  'registered-mcp/detail': RegisteredMcpDetailPage,
  palette: PalettePage,
  notifications: NotificationKindsPage,
  restart: SelfRestartPage,
  runtime: RuntimePage,
}

export function SettingsScreen({ page }: { page: SettingsPage }) {
  const Page = pages[page]
  useEffect(() => forgetSettingsPosition, [])
  return (
    <main class="page settings-screen">
      <Page key={page} />
      <LeaveDialog />
    </main>
  )
}
