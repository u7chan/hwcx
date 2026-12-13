import './projects.css'
import { useEffect, useState } from 'hono/jsx/dom'
import type { Project, Worktree } from '../shared/project'
import { api } from './api'

function GitPath({ value }: { value: string }) {
  return <code>{value.split('/').map((part, i) => <span key={i}>{i > 0 && <>/<wbr /></>}{part}</span>)}</code>
}

function Location({ tree }: { tree: Worktree }) {
  return <>
    <GitPath value={tree.branch} />
    <br />
    <GitPath value={tree.path} />
  </>
}

function ProjectView({ project }: { project: Project }) {
  const { repository, agents, worktrees } = project
  return (
    <article>
      <h3>{project.name}</h3>
      {repository.kind === 'remote'
        ? <p>リモート Git<br /><GitPath value={repository.url} /></p>
        : <p>ローカル Git<br /><GitPath value={repository.path} /></p>}
      <h4>
        エージェント{' '}
        <button
          type="button"
          class="add-agent"
          aria-label={`${project.name} にエージェントを追加`}
          onClick={() => alert(`${project.name} へのエージェント追加は準備中です。`)}
        >
          ＋
        </button>
      </h4>
      {agents.length === 0 && <p>なし</p>}
      <ul class="agents">
        {agents.map((agent) => {
          const tree = worktrees.find((item) => item.id === agent.worktreeId)
          return (
            <li key={agent.id}>
              <button
                type="button"
                class="agent"
                onClick={() => alert(`${agent.name} の詳細は準備中です。`)}
              >
                <span>
                  <strong>{agent.name}</strong><br />
                  {tree ? <Location tree={tree} /> : '作業先が見つかりません'}
                </span>
                <span class="agent-chevron" aria-hidden="true">›</span>
              </button>
            </li>
          )
        })}
      </ul>
    </article>
  )
}

export function Projects() {
  const [projects, setProjects] = useState<Project[]>([])
  const [message, setMessage] = useState('読み込み中…')

  useEffect(() => {
    async function load() {
      const response = await api.projects.$get()
      if (!response.ok) throw new Error()
      const data = await response.json()
      setProjects(data)
      setMessage(data.length ? '' : 'プロジェクトはありません')
    }
    load().catch(() => setMessage('プロジェクトを取得できません'))
  }, [])

  return (
    <>
      <h2><small>プロジェクト（サンプル）</small></h2>
      {message && <p>{message}</p>}
      {projects.map((project) => <ProjectView key={project.id} project={project} />)}
    </>
  )
}
