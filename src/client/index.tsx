import './global.css'
import { render } from 'hono/jsx/dom'
import { CoreStatus } from './core/core-status'
import { Projects } from './projects/projects'
import { loadCoreStatus } from './core/core-store'
import { loadProjects } from './projects/projects-store'

function App() {
  return (
    <>
      <h1>
        <small>orc</small>
      </h1>
      <CoreStatus />
      <Projects />
    </>
  )
}

render(<App />, document.getElementById('root')!)

void loadCoreStatus()
void loadProjects()
