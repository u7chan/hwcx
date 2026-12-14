import { GitHubIcon } from './github-icon'
import { OptionsMenu } from './options-menu'
import { StrokeIcon } from './stroke-icon'
import { showMessage } from '../dialog-store'
import { useRef, useState } from 'hono/jsx'
import { computed } from 'hono/jsx/signal'
import { memo } from 'hono/jsx/dom'
import { AddProject } from './add-project'
import { AgentMenu } from './agent-menu'
import { InfoHint } from './info-hint'
import { ProviderIcon } from './provider-icons'
import { AddAgent } from './add-agent'
import './projects.css'
import type { Project, Worktree, Agent } from '../../shared/project'
import {
  agentStatuses,
  agentHash,
  currentHash,
  projectsState,
  reorderProjects,
  unregisterProject,
} from './projects-store'

function slideCards(list: Element, tops: Map<string | undefined, number>, dropped?: string) {
  const duration = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 280
  for (const card of list.children as HTMLCollectionOf<HTMLElement>) {
    const shift = (tops.get(card.dataset.projectId) ?? 0) - card.getBoundingClientRect().top
    const slide = card.animate(
      [{ transform: `translateY(${shift}px)` }, { transform: 'translateY(0)' }],
      { duration: shift ? duration : 0, easing: 'cubic-bezier(0.2, 0.9, 0.3, 1)' },
    )
    if (card.dataset.projectId === dropped)
      void slide.finished.then(() => card.classList.remove('dragging'))
  }
}

function dragProject(event: PointerEvent) {
  if (event.button !== 0) return
  event.preventDefault()
  const handle = event.currentTarget as HTMLButtonElement
  const card = handle.closest<HTMLElement>('.project-card')!
  const list = card.parentElement!
  const cards = [...list.children] as HTMLElement[]
  const others = cards.filter((item) => item !== card)
  const start = cards.indexOf(card)
  const grabOffset = event.clientY - card.getBoundingClientRect().top
  let pointerY = event.clientY
  let shift = 0
  let target = start
  let frame = 0

  const follow = () => {
    const edgeScroll = pointerY < 64 ? -10 : pointerY > innerHeight - 64 ? 10 : 0
    if (edgeScroll) {
      scrollBy(0, edgeScroll)
      list.closest('.sidebar')?.scrollBy(0, edgeScroll)
    }
    shift = pointerY - grabOffset - (card.getBoundingClientRect().top - shift)
    card.style.transform = `translateY(${shift}px)`
    const center = pointerY - grabOffset + card.offsetHeight / 2
    target = others.filter((item) => {
      const rect = item.getBoundingClientRect()
      return rect.top + rect.height / 2 < center
    }).length
    const dropAt = target === start ? -1 : target
    others.forEach((item, i) => {
      item.dataset.drop =
        i === dropAt ? 'before' : i === others.length - 1 && dropAt === others.length ? 'after' : ''
    })
    frame = requestAnimationFrame(follow)
  }

  handle.setPointerCapture(event.pointerId)
  card.classList.add('dragging')
  frame = requestAnimationFrame(follow)
  handle.onpointermove = (move) => {
    pointerY = move.clientY
  }
  handle.onlostpointercapture = () => {
    cancelAnimationFrame(frame)
    handle.onpointermove = null
    handle.onlostpointercapture = null
    const tops = new Map(
      cards.map((item) => [item.dataset.projectId, item.getBoundingClientRect().top]),
    )
    for (const item of others) item.dataset.drop = ''
    card.style.transform = ''
    const ids = others.map((item) => item.dataset.projectId!)
    ids.splice(target, 0, card.dataset.projectId!)
    if (target !== start) void reorderProjects(ids)
    requestAnimationFrame(() => slideCards(list, tops, card.dataset.projectId))
  }
}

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

const visibleStatuses = new Set(['working', 'blocked', 'done'])

function Location({ tree }: { tree: Worktree }) {
  const branch = Array.from(tree.branch)
  const folder = tree.path.split('/').filter(Boolean).at(-1) ?? '/'
  return (
    <div class="agent-location">
      <InfoHint copyValue={tree.branch}>
        {() => (
          <>
            <svg
              aria-hidden="true"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              stroke-width="1.4"
            >
              <circle cx="4" cy="3" r="1.5" />
              <circle cx="4" cy="13" r="1.5" />
              <circle cx="12" cy="5" r="1.5" />
              <path d="M4 4.5v7M12 6.5c0 3-8 2-8 5" />
            </svg>
            <code class="branch-name">
              <span>{branch.slice(0, -5).join('')}</span>
              {branch.slice(-5).join('')}
            </code>
          </>
        )}
      </InfoHint>
      <InfoHint copyValue={tree.path}>
        {() => (
          <>
            <svg
              aria-hidden="true"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              stroke-width="1.4"
              stroke-linejoin="round"
            >
              <path d="M2 3h4l2 2h6v8H2Z" />
            </svg>
            <code class="folder-name">{folder}</code>
          </>
        )}
      </InfoHint>
    </div>
  )
}

const AgentRow = memo(({ agent, projectId }: { agent: Agent; projectId: string }) => {
  const href = agentHash(projectId, agent.id)
  const name = agent.name
  const status = computed(() => agentStatuses.value[agent.id]).value
  return (
    <li>
      <a
        class="agent"
        href={href}
        aria-current={computed(() => currentHash.value === href).value ? 'page' : undefined}
      >
        <ProviderIcon id={agent.provider} />
        <span class="agent-name">{name}</span>
        {status && visibleStatuses.has(status) && (
          <span class="agent-status" data-status={status}>
            {status === 'blocked' && '入力待ち'}
          </span>
        )}
      </a>
      <AgentMenu
        worktreeId={agent.worktreeId}
        projectId={projectId}
        agentId={agent.id}
        name={name}
        busy={status === 'working'}
      />
    </li>
  )
})

const ProjectView = memo(function ProjectView({
  project,
  movable,
}: {
  project: Project
  movable: boolean
}) {
  const { repository, agents, worktrees } = project
  const [removing, setRemoving] = useState(false)
  const [error, setError] = useState('')
  const menu = useRef<HTMLDivElement>(null)
  return (
    <article class="project-card" data-project-id={project.id}>
      <div class="project-heading">
        <div class="project-title">
          <h3>{project.name}</h3>
          <p class="repository">
            {repository.kind === 'remote' ? (
              <GitHubIcon />
            ) : (
              <svg role="img" viewBox="0 .113 91.887 91.887" fill="currentColor">
                <title>ローカル Git</title>
                <path d="M90.156 41.965 50.036 1.848a5.92 5.92 0 0 0-8.372 0l-8.328 8.332 10.566 10.566a7.03 7.03 0 0 1 7.23 1.684 7.03 7.03 0 0 1 1.669 7.277l10.187 10.184a7.03 7.03 0 0 1 7.278 1.672 7.04 7.04 0 0 1 0 9.957 7.05 7.05 0 0 1-9.965 0 7.04 7.04 0 0 1-1.528-7.66l-9.5-9.497V59.36a7.04 7.04 0 0 1 1.86 11.29 7.04 7.04 0 0 1-9.957 0 7.04 7.04 0 0 1 0-9.958 7.1 7.1 0 0 1 2.304-1.539V33.926a7.05 7.05 0 0 1-3.82-9.234l-10.418-10.42L1.73 41.777a5.925 5.925 0 0 0 0 8.371L41.852 90.27a5.925 5.925 0 0 0 8.37 0l39.934-39.934a5.925 5.925 0 0 0 0-8.371" />
              </svg>
            )}
            <GitPath value={repository.kind === 'remote' ? repository.url : repository.path} />
          </p>
        </div>
        <div class="project-actions">
          {movable && (
            <button type="button" class="project-action project-grip" onPointerDown={dragProject}>
              <StrokeIcon
                path="M9 5h.01M9 12h.01M9 19h.01M15 5h.01M15 12h.01M15 19h.01"
                strokeWidth={3}
              />
            </button>
          )}
          <OptionsMenu triggerClass="project-action agent-options" menuHeight={64} menuRef={menu}>
            <button
              type="button"
              class="danger"
              disabled={removing}
              onClick={() => {
                menu.current?.hidePopover()
                showMessage(`「${project.name}」の登録を解除しますか？`, {
                  description: 'リポジトリと作業ファイルは残ります。',
                  label: '解除する',
                  onConfirm: async () => {
                    setRemoving(true)
                    setError(await unregisterProject(project.id))
                    setRemoving(false)
                  },
                })
              }}
            >
              <StrokeIcon path="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2ZM9 14h6" />
              登録を解除
            </button>
          </OptionsMenu>
        </div>
      </div>
      {error && <small role="alert">{error}</small>}
      <section class="agent-panel">
        <h4>
          エージェント <AddAgent project={project} />
        </h4>
        {agents.length === 0 && <p>エージェントはありません</p>}
        {Array.from(
          Map.groupBy(agents, (agent) => agent.worktreeId),
          ([id, group]) => {
            const tree = worktrees.find((item) => item.id === id)
            return (
              <div key={id}>
                {tree ? <Location tree={tree} /> : '作業先が見つかりません'}
                <ul class="agents">
                  {group.map((agent) => (
                    <AgentRow key={agent.id} agent={agent} projectId={project.id} />
                  ))}
                </ul>
              </div>
            )
          },
        )}
      </section>
    </article>
  )
})

function ProjectList() {
  const state = projectsState.value
  if (state.status === 'loading') return <p>読み込み中…</p>
  if (state.status === 'error') return <p>プロジェクトを取得できません</p>
  if (!state.projects.length) return <p>プロジェクトはありません</p>

  return (
    <div class="project-list">
      {state.projects.map((project) => (
        <ProjectView key={project.id} project={project} movable={state.projects.length > 1} />
      ))}
    </div>
  )
}

export function Projects() {
  return (
    <>
      <h2 class="projects-heading">
        プロジェクト <AddProject />
      </h2>
      <ProjectList />
    </>
  )
}
