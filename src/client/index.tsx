import { watchGit } from './projects/git-store'
import './global.css'
import { MessageDialog } from './message-dialog'
import { AuthGate } from './auth/auth-gate'
import { checkSession } from './auth/auth-store'
import { effect } from 'hono/jsx/signal'
import { closeFilePreviewOnAgentChange } from './projects/file-preview-store'
import { watchHistory } from './projects/history-store'
import { render } from 'hono/jsx/dom'
import { Conversation } from './projects/conversation'
import { Projects } from './projects/projects'
import { StrokeIcon } from './projects/stroke-icon'
import { Settings } from './settings/settings'
import { followSystemTheme } from './settings/theme-store'
import { loadCoreStatus } from './core/core-store'
import { Usage } from './usage/usage'
import { watchUsage } from './usage/usage-store'
import {
  currentHash,
  getSelectedAgent,
  loadProjects,
  loadModels,
  watchAgentStatuses,
  watchDraftFiles,
} from './projects/projects-store'

function App() {
  const agent = getSelectedAgent()

  return (
    <div class="workspace">
      <MessageDialog />
      <aside class="sidebar">
        <header class="app-header">
          <h1>HWCX</h1>
          <Usage />
          <Settings />
        </header>
        <Projects />
      </aside>
      <div
        class="sidebar-resizer"
        role="separator"
        aria-orientation="vertical"
        tabIndex={0}
        onPointerDown={(event) => {
          if (event.button !== 0) return
          const handle = event.currentTarget as HTMLDivElement
          handle.setPointerCapture(event.pointerId)
          handle.onlostpointercapture = () => {
            handle.onpointermove = null
          }
          const offset = event.clientX - handle.offsetLeft
          handle.onpointermove = (move) => {
            handle.parentElement!.style.setProperty('--sidebar-width', `${move.clientX - offset}px`)
          }
        }}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
          event.preventDefault()
          const handle = event.currentTarget as HTMLDivElement
          const width = handle.offsetLeft + (event.key === 'ArrowLeft' ? -16 : 16)
          handle.parentElement!.style.setProperty('--sidebar-width', `${width}px`)
        }}
      />
      {agent ? (
        <Conversation key={currentHash.value} agent={agent} />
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
    </div>
  )
}

followSystemTheme()

render(
  <AuthGate>
    <App />
  </AuthGate>,
  document.getElementById('root')!,
)

void checkSession().then((ok) => {
  if (!ok) return
  void loadCoreStatus()
  watchUsage()
  effect(watchDraftFiles)
  effect(watchHistory)
  effect(watchGit)
  effect(closeFilePreviewOnAgentChange)
  void loadProjects()
  void loadModels()
  watchAgentStatuses(document.querySelector('.sidebar')!)
})
