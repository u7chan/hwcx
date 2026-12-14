import './global.css'
import { MessageDialog } from './message-dialog'
import { AuthGate } from './auth/auth-gate'
import { checkSession, logout } from './auth/auth-store'
import { effect } from 'hono/jsx/signal'
import { watchHistory } from './projects/history-store'
import { render } from 'hono/jsx/dom'
import { CoreStatus } from './core/core-status'
import { Conversation } from './projects/conversation'
import { Projects } from './projects/projects'
import { loadCoreStatus } from './core/core-store'
import {
  currentHash,
  displayName,
  getSelectedAgent,
  loadProjects,
  loadModels,
  watchAgentStatuses,
  watchDraftImages,
} from './projects/projects-store'

function App() {
  const agent = getSelectedAgent()

  return (
    <div class="workspace">
      <MessageDialog />
      <aside class="sidebar">
        <header class="app-header">
          <h1>HWCX</h1>
          <CoreStatus />
          <button type="button" onClick={logout}>
            ログアウト
          </button>
        </header>
        <Projects />
      </aside>
      <div
        class="sidebar-resizer"
        role="separator"
        aria-label="サイドバーの幅"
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
        <Conversation
          key={currentHash.value}
          agent={{ ...agent, name: displayName(currentHash.value, agent.name) }}
        />
      ) : (
        <p class="empty-chat">エージェントを選択してください</p>
      )}
    </div>
  )
}

render(
  <AuthGate>
    <App />
  </AuthGate>,
  document.getElementById('root')!,
)

void checkSession().then((ok) => {
  if (!ok) return
  void loadCoreStatus()
  effect(watchDraftImages)
  effect(watchHistory)
  void loadProjects()
  void loadModels()
  watchAgentStatuses(document.querySelector('.sidebar')!)
})
