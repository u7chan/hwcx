import './projects.css'
import { ProviderIcon } from './provider-icons'
import type { Project, Worktree } from '../../shared/project'
import { displayName, agentStatuses, agentHash, currentHash, projectsState } from './projects-store'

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

const icons = new Map([
  ['working', { label: '作業中', color: '#0758bd', path: 'M21 12a9 9 0 1 1-9-9' }],
  [
    'blocked',
    {
      label: '確認待ち',
      color: '#c45100',
      path: 'M5 3h14a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2h-9l-5 4v-4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z M12 7v4m0 3v.1',
    },
  ],
  ['done', { label: '完了', color: '#087448', path: 'M8 12l3 3 5-6' }],
  ['idle', { label: '待機中', color: '#586779', path: 'M12 7v5l3 2' }],
])

function AgentStatus({ id }: { id: string }) {
  const status = agentStatuses.value[id]
  if (!status) return null
  const icon = icons.get(status)
  if (!icon) return null
  return (
    <svg
      role="img"
      aria-label={icon.label}
      class={status === 'working' ? 'agent-spinner' : undefined}
      width="21"
      height="21"
      viewBox="0 0 24 24"
      fill="none"
      stroke={icon.color}
      stroke-width={status === 'blocked' ? 2.5 : 2.2}
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <title>{icon.label}</title>
      {(status === 'done' || status === 'idle') && <circle cx="12" cy="12" r="9" />}
      <path d={icon.path} />
    </svg>
  )
}

function ProjectView({ project }: { project: Project }) {
  const { repository, agents, worktrees } = project
  return (
    <article>
      <h3>{project.name}</h3>
      <p class="repository">
        {repository.kind === 'remote' ? (
          <svg role="img" aria-label="リモート Git" viewBox="0 0 16 16" fill="currentColor">
            <title>リモート Git</title>
            <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z" />
          </svg>
        ) : (
          <svg
            role="img"
            aria-label="ローカル Git"
            viewBox="0 .113 91.887 91.887"
            fill="currentColor"
          >
            <title>ローカル Git</title>
            <path d="M90.156 41.965 50.036 1.848a5.92 5.92 0 0 0-8.372 0l-8.328 8.332 10.566 10.566a7.03 7.03 0 0 1 7.23 1.684 7.03 7.03 0 0 1 1.669 7.277l10.187 10.184a7.03 7.03 0 0 1 7.278 1.672 7.04 7.04 0 0 1 0 9.957 7.05 7.05 0 0 1-9.965 0 7.04 7.04 0 0 1-1.528-7.66l-9.5-9.497V59.36a7.04 7.04 0 0 1 1.86 11.29 7.04 7.04 0 0 1-9.957 0 7.04 7.04 0 0 1 0-9.958 7.1 7.1 0 0 1 2.304-1.539V33.926a7.05 7.05 0 0 1-3.82-9.234l-10.418-10.42L1.73 41.777a5.925 5.925 0 0 0 0 8.371L41.852 90.27a5.925 5.925 0 0 0 8.37 0l39.934-39.934a5.925 5.925 0 0 0 0-8.371" />
          </svg>
        )}
        <GitPath value={repository.kind === 'remote' ? repository.url : repository.path} />
      </p>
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
          const href = agentHash(project.id, agent.id)
          const tree = worktrees.find((item) => item.id === agent.worktreeId)
          return (
            <li key={agent.id}>
              <a
                class="agent"
                href={href}
                aria-current={currentHash.value === href ? 'page' : undefined}
              >
                <span class="agent-info">
                  <strong>
                    <span class="agent-name">
                      {agent.terminal && <ProviderIcon id={agent.id} />}
                      {displayName(href, agent.name)}
                    </span>
                    {agent.terminal && <AgentStatus id={agent.id} />}
                  </strong>
                  {tree ? <Location tree={tree} /> : '作業先が見つかりません'}
                </span>
                <span class="agent-chevron" aria-hidden="true">
                  ›
                </span>
              </a>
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
      <h2>
        <small>プロジェクト</small>{' '}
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
