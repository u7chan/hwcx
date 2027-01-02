import { Messaging } from './projects/messaging'
import { GitCleanupDialog } from './projects/git-cleanup'
import { FavoritePathsDialog } from './projects/favorite-paths'
import { FavoritePromptsDialog } from './projects/favorite-prompts'
import { EnvironmentDialog } from './environment/environment-dialog'
import { NextAgentDialog } from './projects/add-agent'
import { AgentSettingsDialog } from './projects/agent-settings'
import { watchApprovals } from './projects/messaging-store'
import { Logo } from './logo'
import { watchGit } from './projects/git-store'
import './global.css'
import './palettes.css'
import { MessageDialog } from './message-dialog'
import { AuthGate } from './auth/auth-gate'
import { checkSession } from './auth/auth-store'
import { effect } from 'hono/jsx/signal'
import {
  leaveBrowsedWorktree,
  leaveBrowsedWorktreeOnAgentSwitch,
  switchFilePreviewWithWorkspace,
  refreshFileListAfterWork,
} from './projects/file-preview-store'
import { loadListedThreads, updateClockAtCacheExpiry, watchHistory } from './projects/history-store'
import { render } from 'hono/jsx/dom'
import { Projects } from './projects/projects'
import { AddProject } from './projects/add-project'
import { Conversation } from './projects/conversation'
import { ThreadListScreen } from './projects/thread-list'
import { StrokeIcon } from './projects/stroke-icon'
import { readStorage, writeStorage } from './storage'
import { followVisibleArea } from './visible-area'
import { Resizer } from './resizer'
import { loadSelfRestartSettings } from './settings/self-restart-store'
import { loadIsolation } from './settings/isolation-store'
import { loadNotifications, reportViewedAgent } from './settings/notifications-store'
import { loadLastChoices, watchLastChoices } from './settings/last-choices-store'
import { loadDelegationPrompts } from './settings/delegation-prompts-store'
import { loadSystemPrompt } from './settings/system-prompt-store'
import { SettingsButton, SettingsScreen } from './settings/settings'
import { refreshConversationLog } from './settings/access-log-store'
import { prepareSettingsPage } from './settings/settings-page-loader'
import { settingsPage } from './settings/settings-page-store'
import { Ports } from './ports/ports'
import { watchPorts } from './ports/ports-store'
import { followSystemTheme } from './settings/theme-store'
import { appSettings, applyTitle, loadAppSettings } from './settings/app-settings-store'
import { loadCoreStatus } from './core/core-store'
import { UpdateNotice } from './core/update-notice'
import { Usage, UsageDialog } from './usage/usage'
import { watchNow } from './now-store'
import { watchUsage } from './usage/usage-store'
import { HostLoadMeter } from './host-load/host-load'
import { watchHostLoad } from './host-load/host-load-store'
import { chatHash, navigateToTop, threadListOpen } from './projects/navigation-store'
import { browsedWorktree, getSelectedAgent, loadProjects } from './projects/projects-store'
import { FilePreview } from './projects/file-preview'
import { loadModels } from './projects/models-store'
import { watchAgentStatuses } from './projects/agent-status-store'
import { watchDraftFiles } from './projects/drafts-store'
import { prepareSlashItems } from './projects/slash-items-store'
import {
  refreshPullRequestAfterWork,
  watchPullRequest,
  watchPullRequests,
} from './projects/pull-request-store'

let sidebarWidth = Number(readStorage('sidebar-width'))

function App() {
  const agent = getSelectedAgent()

  return (
    <div
      class="workspace"
      style={sidebarWidth > 0 ? { '--sidebar-width': `${sidebarWidth}px` } : undefined}
    >
      <MessageDialog />
      <UpdateNotice />
      <Messaging />
      <UsageDialog />
      <GitCleanupDialog />
      <FavoritePathsDialog />
      <FavoritePromptsDialog />
      <EnvironmentDialog />
      <NextAgentDialog />
      <AgentSettingsDialog />
      <aside class="sidebar">
        <header class="app-header">
          <Logo onClick={() => navigateToTop(leaveBrowsedWorktree)} />
          {appSettings.value.showHostLoad && <HostLoadMeter />}
          <Ports />
          <AddProject />
          <SettingsButton />
        </header>
        <Projects />
        <footer class="sidebar-usage">
          <Usage />
        </footer>
      </aside>
      <Resizer
        onResize={(left, handle) =>
          handle.parentElement!.style.setProperty('--sidebar-width', `${left}px`)
        }
        onResizeEnd={(handle) => {
          sidebarWidth = handle.getBoundingClientRect().left
          handle.parentElement!.style.setProperty('--sidebar-width', `${sidebarWidth}px`)
          writeStorage('sidebar-width', String(sidebarWidth))
        }}
      />
      {agent && !settingsPage.value && !threadListOpen.value ? (
        <Conversation key={chatHash.value} agent={agent} />
      ) : (
        <div class="page-area">
          {settingsPage.value ? (
            <SettingsScreen page={settingsPage.value} />
          ) : agent ? (
            <ThreadListScreen key={chatHash.value} />
          ) : (
            <div class="empty-chat">
              <StrokeIcon
                path="M14 4.1 12 6M5.1 8l-2.9-.8M6 12l-1.9 2M7.2 2.2 8 5.1M9.04 9.69a.5.5 0 0 1 .65-.65l11 4.5a.5.5 0 0 1-.07.95l-4.35 1.04a1 1 0 0 0-.74.74l-1.04 4.35a.5.5 0 0 1-.95.07z"
                size={36}
                strokeWidth={1.6}
              />
              <span>エージェントを選択してください</span>
            </div>
          )}
          {browsedWorktree.value && <FilePreview />}
        </div>
      )}
    </div>
  )
}

followSystemTheme()
followVisibleArea()
effect(applyTitle)

render(
  <AuthGate>
    <App />
  </AuthGate>,
  document.getElementById('root')!,
)

if ('serviceWorker' in navigator) {
  void navigator.serviceWorker.register('/sw.js').catch(console.error)
}

void checkSession(() => Promise.all([loadAppSettings(), loadLastChoices()])).then((ok) => {
  if (!ok) return
  void loadCoreStatus()
  void loadSelfRestartSettings()
  void loadSystemPrompt()
  void loadDelegationPrompts()
  void loadNotifications()
  void loadIsolation()
  watchLastChoices()
  watchNow()
  watchUsage()
  effect(watchHostLoad)
  effect(prepareSettingsPage)
  effect(refreshConversationLog)
  effect(watchDraftFiles)
  effect(prepareSlashItems)
  effect(watchHistory)
  effect(loadListedThreads)
  effect(updateClockAtCacheExpiry)
  effect(watchGit)
  effect(leaveBrowsedWorktreeOnAgentSwitch)
  effect(switchFilePreviewWithWorkspace)
  effect(refreshFileListAfterWork)
  effect(watchPullRequest)
  effect(watchPullRequests)
  effect(refreshPullRequestAfterWork)
  void loadProjects()
  void loadModels()
  watchAgentStatuses()
  effect(reportViewedAgent)
  watchPorts()
  watchApprovals()
})
