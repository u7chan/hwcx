import './projects.css'
import type { Project, Worktree } from '../../shared/project'
import { projectsState } from './projects-store'

function GitPath({ value }: { value: string }) {
  return (
    <code>
      {value.split('/').map((part, i) => (
        <span key={i}>
          {i > 0 && (
            <>
              /<wbr />
            </>
          )}
          {part}
        </span>
      ))}
    </code>
  )
}

function Location({ tree }: { tree: Worktree }) {
  return (
    <>
      <GitPath value={tree.branch} />
      <br />
      <GitPath value={tree.path} />
    </>
  )
}

function ProjectView({ project }: { project: Project }) {
  const { repository, agents, worktrees } = project
  return (
    <article>
      <h3>{project.name}</h3>
      {repository.kind === 'remote' ? (
        <p>
          リモート Git
          <br />
          <GitPath value={repository.url} />
        </p>
      ) : (
        <p>
          ローカル Git
          <br />
          <GitPath value={repository.path} />
        </p>
      )}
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
                  <strong>{agent.name}</strong>
                  <br />
                  {tree ? <Location tree={tree} /> : '作業先が見つかりません'}
                </span>
                <span class="agent-chevron" aria-hidden="true">
                  ›
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </article>
  )
}

function ProjectList() {
  const state = projectsState.value
  if (state.status === 'loading') return <p>読み込み中…</p>
  if (state.status === 'error') return <p>プロジェクトを取得できません</p>
  if (!state.projects.length) return <p>プロジェクトはありません</p>

  return (
    <>
      {state.projects.map((project) => (
        <ProjectView key={project.id} project={project} />
      ))}
    </>
  )
}

export function Projects() {
  return (
    <>
      <h2 class="projects-heading">
        <small>プロジェクト</small>
        <button
          type="button"
          class="add-project"
          aria-label="プロジェクトを追加"
          onClick={() => alert('プロジェクト追加は準備中です。')}
        >
          ＋
        </button>
      </h2>
      <ProjectList />
    </>
  )
}
