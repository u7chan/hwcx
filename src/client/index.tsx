import './global.css'
import { render } from 'hono/jsx/dom'
import { CoreStatus } from './core/core-status'
import { Conversation } from './projects/conversation'
import { Projects } from './projects/projects'
import { loadCoreStatus } from './core/core-store'
import { getSelectedAgent, loadProjects } from './projects/projects-store'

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
      </aside>
      {agent ? (
        <Conversation agent={agent} />
      ) : (
        <p class="empty-chat">エージェントを選択してください</p>
      )}
    </div>
  )
}

render(<App />, document.getElementById('root')!)

void loadCoreStatus()
void loadProjects()
