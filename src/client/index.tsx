import './global.css'
import { AuthGate } from './auth/auth-gate'
import { checkSession, logout } from './auth/auth-store'
import { effect } from 'hono/jsx/signal'
import { watchHistory, watchReply } from './projects/history-store'
import { render } from 'hono/jsx/dom'
import { CoreStatus } from './core/core-status'
import { Conversation } from './projects/conversation'
import { Projects } from './projects/projects'
import { loadCoreStatus } from './core/core-store'
import { currentHash, getSelectedAgent, loadProjects } from './projects/projects-store'

function App() {
  const agent = getSelectedAgent()

  return (
    <div class="workspace">
      <aside class="sidebar">
        <header class="app-header">
          <h1>
            <small>orc</small>
          </h1>
          <CoreStatus />
        </header>
        <Projects />
        <button type="button" onClick={logout}>
          ログアウト
        </button>
      </aside>
      {agent ? (
        <Conversation key={currentHash.value} agent={agent} />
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
  effect(watchHistory)
  effect(watchReply)
  void loadProjects()
})
