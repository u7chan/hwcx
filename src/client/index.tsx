import './global.css'
import { render } from 'hono/jsx/dom'
import { CoreStatus } from './core/core-status'
import { Conversation } from './projects/conversation'
import { Projects } from './projects/projects'
import { loadCoreStatus } from './core/core-store'
import { agentHash, currentHash, loadProjects, projectsState } from './projects/projects-store'

function App() {
  const hash = currentHash.value
  const state = projectsState.value
  if (hash.startsWith('#chat/')) {
    if (state.status === 'loading') return <p>読み込み中…</p>
    if (state.status === 'error') return <p>プロジェクトを取得できません</p>
    for (const project of state.projects) {
      const agent = project.agents.find((item) => agentHash(project.id, item.id) === hash)
      if (agent) return <Conversation agent={agent} />
    }
  }

  return (
    <>
      <header class="app-header">
        <h1>
          <small>orc</small>
        </h1>
        <CoreStatus />
      </header>
      <Projects />
    </>
  )
}

render(<App />, document.getElementById('root')!)

void loadCoreStatus()
void loadProjects()
