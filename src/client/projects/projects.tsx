import { defaultBranchName } from '../../shared/project'
import { gitStates, updateGit } from './git-store'
import { GitHubIcon } from './github-icon'
import { OptionsMenu } from './options-menu'
import { itemTops, slideItems } from './slide-items'
import { StrokeIcon } from './stroke-icon'
import { showMessage } from '../dialog-store'
import { useRef, useState } from 'hono/jsx'
import { computed } from 'hono/jsx/signal'
import { AddProject } from './add-project'
import { AgentMenu } from './agent-menu'
import { InfoHint } from './info-hint'
import { MiddleEllipsis } from './middle-ellipsis'
import { copyText } from './copy-button'
import { Elapsed } from './elapsed'
import { formatFinishedTime } from './clock'
import { githubRepositoryUrl } from '../../shared/remote'
import { ProviderIcon } from './provider-icons'
import { AttentionIcon, Spinner } from './status-icon'
import { AddAgent } from './add-agent'
import './projects.css'
import type { BranchSync, GitRepository, Project, Worktree, Agent } from '../../shared/project'
import {
  agentStatuses,
  agentHash,
  currentHash,
  listScope,
  listScopes,
  projectsState,
  reorderAgents,
  reorderProjects,
  setListScope,
  unregisterProject,
} from './projects-store'

function pressGrip(event: PointerEvent, reorder: (ids: string[]) => Promise<void>) {
  if (event.button !== 0) return
  event.preventDefault()
  dragItem(event.currentTarget as HTMLElement, event.pointerId, event.clientY, reorder)
}

function pressProject(event: PointerEvent) {
  if (event.pointerType !== 'touch' || (event.target as Element).closest('.drag-grip')) {
    pressGrip(event, reorderProjects)
    return
  }
  const handle = event.currentTarget as HTMLElement
  let pointerY = event.clientY
  const longPress = setTimeout(() => {
    navigator.vibrate?.(10)
    dragItem(handle, event.pointerId, pointerY, reorderProjects)
  }, 300)
  handle.onpointermove = (move) => {
    pointerY = move.clientY
  }
  handle.onpointerup = handle.onpointercancel = () => clearTimeout(longPress)
}

function dragItem(
  handle: HTMLElement,
  pointerId: number,
  startY: number,
  reorder: (ids: string[]) => Promise<void>,
) {
  const dragged = handle.closest<HTMLElement>('[data-drag-id]')!
  const list = dragged.parentElement!
  const scroller = list.closest('.project-scroll')!
  const fixedHeading = document.querySelector('.projects-heading')!
  const items = [...list.children] as HTMLElement[]
  const others = items.filter((item) => item !== dragged)
  const start = items.indexOf(dragged)
  const grabOffset = startY - dragged.getBoundingClientRect().top
  const bottomOf = (item: HTMLElement) => item.offsetTop + item.offsetHeight
  const vacatedHeight =
    start < others.length
      ? others[start]!.offsetTop - dragged.offsetTop
      : bottomOf(dragged) - bottomOf(others[start - 1]!)
  const centers = others.map((item) => item.offsetTop - items[0]!.offsetTop + item.offsetHeight / 2)
  let pointerY = startY
  let shift = 0
  let target = start
  let frame = 0

  const follow = () => {
    const visibleTop = fixedHeading.getBoundingClientRect().bottom
    const visibleBottom = innerHeight - 64
    const { top: listTop, bottom: listBottom } = list.getBoundingClientRect()
    const edgeScroll =
      pointerY < visibleTop && listTop < visibleTop
        ? -10
        : pointerY > visibleBottom && listBottom > visibleBottom
          ? 10
          : 0
    if (edgeScroll) {
      scrollBy(0, edgeScroll)
      scroller.scrollBy(0, edgeScroll)
    }
    const bounds = list.getBoundingClientRect()
    const top = Math.min(
      Math.max(pointerY - grabOffset, bounds.top),
      bounds.bottom - dragged.offsetHeight,
    )
    shift = top - (dragged.getBoundingClientRect().top - shift)
    dragged.style.transform = `translateY(${shift}px)`
    const draggedTop = top - bounds.top
    const draggedBottom = draggedTop + dragged.offsetHeight
    target = centers.filter((center, i) =>
      i < start ? center <= draggedTop : center < draggedBottom,
    ).length
    others.forEach((item, i) => {
      const makeRoom =
        i < start ? (i >= target ? vacatedHeight : 0) : i < target ? -vacatedHeight : 0
      item.style.transform = `translateY(${makeRoom}px)`
    })
    frame = requestAnimationFrame(follow)
  }

  handle.setPointerCapture(pointerId)
  dragged.classList.add('dragging')
  list.classList.add('reordering')
  frame = requestAnimationFrame(follow)
  handle.onpointermove = (move) => {
    pointerY = move.clientY
  }
  handle.onlostpointercapture = () => {
    cancelAnimationFrame(frame)
    handle.onpointermove = null
    handle.onlostpointercapture = null
    const tops = itemTops(list)
    list.classList.remove('reordering')
    for (const item of items) item.style.transform = ''
    const ids = others.map((item) => item.dataset.dragId!)
    ids.splice(target, 0, dragged.dataset.dragId!)
    if (target !== start) void reorder(ids)
    requestAnimationFrame(() => slideItems(list, tops, dragged.dataset.dragId))
  }
}

function DragGrip({ reorder }: { reorder?: (ids: string[]) => Promise<void> }) {
  return (
    <span
      class="drag-grip"
      onPointerDown={reorder && ((event: PointerEvent) => pressGrip(event, reorder))}
    >
      <StrokeIcon path="M9 5h.01M9 12h.01M9 19h.01M15 5h.01M15 12h.01M15 19h.01" strokeWidth={3} />
    </span>
  )
}

const copyIconPath =
  'M15 5V4a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h1M10 8h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2Z'

const githubPages = [
  {
    path: '',
    label: 'リポジトリ',
    icon: 'M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20',
  },
  {
    path: '/issues',
    label: 'Issue 一覧',
    icon: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM13 12a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z',
  },
  {
    path: '/pulls',
    label: 'PR 一覧',
    icon: 'M9 6a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM21 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM13 6h3a2 2 0 0 1 2 2v7M6 9v12',
  },
  {
    path: '/actions',
    label: 'Actions',
    icon: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM10 8l6 4-6 4Z',
  },
]

function card(event: Event) {
  return (event.currentTarget as Element).closest('.project-card')!
}

function GitPath({ value }: { value: string }) {
  const lastSegmentStart = Math.max(value.lastIndexOf('/'), 0)
  return (
    <MiddleEllipsis head={value.slice(0, lastSegmentStart)} tail={value.slice(lastSegmentStart)} />
  )
}

const visibleStatuses = new Set(['working', 'blocked', 'confirm', 'stopped', 'done'])
const unrestartableStatuses = new Set(['working', 'blocked', 'starting'])
const statusLabels: Record<string, string | undefined> = {
  blocked: '入力待ち',
  confirm: 'TUI確認',
  stopped: '未起動',
}

function RepositoryIcon({ repository }: { repository: GitRepository }) {
  if (repository.kind === 'remote') return <GitHubIcon />
  return (
    <svg role="img" viewBox="0 .113 91.887 91.887" fill="currentColor">
      <title>ローカル Git</title>
      <path d="M90.156 41.965 50.036 1.848a5.92 5.92 0 0 0-8.372 0l-8.328 8.332 10.566 10.566a7.03 7.03 0 0 1 7.23 1.684 7.03 7.03 0 0 1 1.669 7.277l10.187 10.184a7.03 7.03 0 0 1 7.278 1.672 7.04 7.04 0 0 1 0 9.957 7.05 7.05 0 0 1-9.965 0 7.04 7.04 0 0 1-1.528-7.66l-9.5-9.497V59.36a7.04 7.04 0 0 1 1.86 11.29 7.04 7.04 0 0 1-9.957 0 7.04 7.04 0 0 1 0-9.958 7.1 7.1 0 0 1 2.304-1.539V33.926a7.05 7.05 0 0 1-3.82-9.234l-10.418-10.42L1.73 41.777a5.925 5.925 0 0 0 0 8.371L41.852 90.27a5.925 5.925 0 0 0 8.37 0l39.934-39.934a5.925 5.925 0 0 0 0-8.371" />
    </svg>
  )
}

function BranchIcon() {
  return (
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
  )
}

function BranchName({ branch }: { branch: string }) {
  const characters = Array.from(branch)
  return (
    <MiddleEllipsis
      key={branch}
      class="branch-name"
      head={characters.slice(0, -5).join('')}
      tail={characters.slice(-5).join('')}
    />
  )
}

function GitCount({ projectId, treeId }: { projectId: string; treeId?: string }) {
  const state = gitStates.value[projectId]
  const sync = treeId
    ? state?.branches?.find((item) => item.id === treeId)?.sync
    : state?.defaultSync
  if (state?.error || sync?.gone) return <span class="git-behind">!</span>
  if (!sync) return null
  return (
    <>
      {sync.ahead > 0 && <span class="git-ahead">↑{sync.ahead}</span>}
      {sync.behind > 0 && <span class="git-behind">↓{sync.behind}</span>}
    </>
  )
}

function upstreamLabel(sync?: BranchSync | null) {
  if (!sync) return 'No upstream branch'
  if (sync.gone) return sync.upstream + '（参照なし）'
  const parts = [sync.upstream]
  if (sync.ahead > 0) parts.push('↑' + sync.ahead)
  if (sync.behind > 0) parts.push('↓' + sync.behind)
  return parts.join(' ')
}

function BranchHint({
  projectId,
  tree,
  branch,
}: {
  projectId: string
  tree?: Worktree
  branch: string
}) {
  const state = gitStates.value[projectId]
  const sync = tree
    ? state?.branches?.find((item) => item.id === tree.id)?.sync
    : state?.defaultSync
  return (
    <InfoHint
      copyValue={branch}
      details={() =>
        !state?.hasRemote && !state?.error ? (
          <span class="git-actions">
            <span>
              {state?.hasRemote === false ? 'Local repository' : <Spinner label="更新中" />}
            </span>
          </span>
        ) : (
          <span class="git-actions">
            <span>
              {state?.busy ? <Spinner label="更新中" /> : (state?.error ?? upstreamLabel(sync))}
            </span>
            <button
              type="button"
              disabled={state?.busy}
              onClick={() => void updateGit(projectId, 'fetch')}
            >
              <StrokeIcon
                size={16}
                path="M6 16a4.5 4.5 0 0 1-.8-8.9A7 7 0 0 1 18.5 8a4 4 0 0 1-.5 8M12 11v10m-4-4 4 4 4-4"
              />
              Fetch
            </button>
            <button
              type="button"
              disabled={!tree?.available || state?.busy || !sync || sync.gone || !sync.behind}
              onClick={() => tree && void updateGit(projectId, 'pull', { ...tree, branch })}
            >
              <StrokeIcon size={16} path="M12 3v13m-5-5 5 5 5-5M5 21h14" />
              Pull
            </button>
          </span>
        )
      }
    >
      {() => (
        <>
          <BranchIcon />
          <BranchName branch={branch} />
          <GitCount projectId={projectId} treeId={tree?.id} />
        </>
      )}
    </InfoHint>
  )
}

function Location({ tree, projectId }: { tree?: Worktree; projectId: string }) {
  if (!tree) return '作業先が見つかりません'
  const state = gitStates.value[projectId]
  const status = state?.branches?.find((item) => item.id === tree.id)
  const branch = status?.branch ?? tree.branch
  const folder = tree.path.split('/').filter(Boolean).at(-1) ?? '/'
  return (
    <>
      <BranchHint projectId={projectId} tree={tree} branch={branch} />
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
    </>
  )
}

function AgentRow({
  agent,
  projectId,
  branch,
  movable,
  showTime,
  first,
  last,
}: {
  agent: Agent
  projectId: string
  branch?: string
  movable?: boolean
  showTime?: boolean
  first: boolean
  last: boolean
}) {
  const href = agentHash(projectId, agent.id)
  const name = agent.name
  const { state: status, sinceMs } = computed(() => agentStatuses.value[agent.id]).value ?? {}
  return (
    <li data-drag-id={agent.id}>
      {movable && <DragGrip reorder={(ids) => reorderAgents(projectId, ids)} />}
      <a
        class="agent"
        href={href}
        aria-current={computed(() => currentHash.value === href).value ? 'page' : undefined}
      >
        <ProviderIcon id={agent.provider} />
        <span class="agent-label">
          <span class="agent-name">{name}</span>
          {branch && (
            <span class="agent-branch">
              <BranchIcon />
              <BranchName
                branch={
                  gitStates.value[projectId]?.branches?.find((item) => item.id === agent.worktreeId)
                    ?.branch ?? branch
                }
              />
              <GitCount projectId={projectId} treeId={agent.worktreeId} />
            </span>
          )}
        </span>
        {showTime && sinceMs && (
          <span class="agent-time" data-status={status}>
            {status === 'working' ? <Elapsed sinceMs={sinceMs} /> : formatFinishedTime(sinceMs)}
          </span>
        )}
        {status && visibleStatuses.has(status) && (
          <span class="agent-status" data-status={status} title={statusLabels[status]}>
            {status === 'working' && <Spinner size={14} />}
            {(status === 'blocked' || status === 'confirm') && <AttentionIcon />}
            {statusLabels[status] && <span class="agent-status-label">{statusLabels[status]}</span>}
          </span>
        )}
      </a>
      <AgentMenu
        worktreeId={agent.worktreeId}
        projectId={projectId}
        agentId={agent.id}
        name={name}
        busy={status === 'working'}
        restartable={!status || !unrestartableStatuses.has(status)}
        first={first}
        last={last}
      />
    </li>
  )
}

function ProjectView({ project, movable }: { project: Project; movable: boolean }) {
  const { repository, agents, worktrees } = project
  const [removing, setRemoving] = useState(false)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const menu = useRef<HTMLDivElement>(null)
  const location = repository.kind === 'remote' ? repository.url : repository.path
  const github = repository.kind === 'remote' ? githubRepositoryUrl(repository.url) : undefined
  const agentGroups = Map.groupBy(agents, (agent) => agent.worktreeId)
  const orderedAgents = [...agentGroups.values()].flat()
  const reorderGroups = (worktreeIds: string[]) =>
    reorderAgents(
      project.id,
      worktreeIds.flatMap((id) => agentGroups.get(id)!.map((agent) => agent.id)),
    )
  return (
    <article class="project-card" data-drag-id={project.id}>
      <div class="project-heading">
        <div
          class="project-title"
          data-movable={String(movable)}
          onPointerDown={movable ? pressProject : undefined}
          onTouchMove={(event: TouchEvent) => {
            if (movable && card(event).classList.contains('dragging')) event.preventDefault()
          }}
          onContextMenu={(event: Event) => movable && event.preventDefault()}
        >
          {movable && <DragGrip />}
          <div class="project-name">
            <h3>{project.name}</h3>
            <p class="repository">
              <RepositoryIcon repository={repository} />
              <GitPath
                value={repository.kind === 'remote' ? repository.url : repository.displayPath}
              />
            </p>
          </div>
        </div>
        <OptionsMenu
          triggerClass="project-action agent-options"
          menuHeight={github ? 296 : 112}
          menuRef={menu}
        >
          {github &&
            githubPages.map((page) => (
              <a
                key={page.path}
                href={github + page.path}
                target="_blank"
                rel="noreferrer"
                onClick={() => menu.current?.hidePopover()}
              >
                <StrokeIcon path={page.icon} />
                {page.label}
                <span class="external-mark">
                  <StrokeIcon
                    path="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"
                    size={16}
                  />
                </span>
              </a>
            ))}
          <button
            type="button"
            onClick={async (event) => {
              if (!(await copyText(location, event.currentTarget as HTMLButtonElement)))
                return showMessage('コピーできませんでした')
              setCopied(true)
              setTimeout(() => {
                menu.current?.hidePopover()
                setCopied(false)
              }, 700)
            }}
          >
            <StrokeIcon path={copied ? 'M4 12 9 17 20 6' : copyIconPath} />
            {copied
              ? 'コピーしました'
              : repository.kind === 'remote'
                ? 'URL をコピー'
                : 'パスをコピー'}
          </button>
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
      {error && <small role="alert">{error}</small>}
      <section class="agent-panel">
        <h4>
          <span class="agent-panel-title">
            <StrokeIcon
              path="M12 8V4H8M6 8h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2ZM2 14h2M20 14h2M15 13v2M9 13v2"
              size={18}
            />
            エージェント
          </span>
          <AddAgent project={project} />
        </h4>
        {agents.length === 0 && <p>エージェントはいません</p>}
        <div>
          {Array.from(agentGroups, ([id, group]) => (
            <div key={id} class="agent-group" data-drag-id={id}>
              <div class="agent-location">
                {agentGroups.size > 1 && <DragGrip reorder={reorderGroups} />}
                <Location tree={worktrees.find((item) => item.id === id)} projectId={project.id} />
              </div>
              <ul class="agents">
                {group.map((agent) => (
                  <AgentRow
                    key={agent.id}
                    agent={agent}
                    projectId={project.id}
                    movable={group.length > 1}
                    first={agent === orderedAgents[0]}
                    last={agent === orderedAgents.at(-1)}
                  />
                ))}
              </ul>
            </div>
          ))}
        </div>
      </section>
    </article>
  )
}

function DefaultBranch({ project }: { project: Project }) {
  const state = gitStates.value[project.id]
  const branch = state?.defaultBranch ?? defaultBranchName(project)
  if (!branch || branch === 'detached HEAD') return null
  const target = state?.branches?.find((item) => item.branch === branch)
  const tree = project.worktrees.find((item) => item.id === target?.id)
  return <BranchHint projectId={project.id} branch={branch} tree={tree} />
}

function IdleProjects({ projects, open }: { projects: Project[]; open: boolean }) {
  return (
    <details class="idle-projects" open={open}>
      <summary>
        <StrokeIcon path="m9 6 6 6-6 6" size={16} />
        ほかのプロジェクト
      </summary>
      <ul>
        {projects.map((project) => (
          <li key={project.id}>
            <RepositoryIcon repository={project.repository} />
            <span class="active-project-name">{project.name}</span>
            <AddAgent project={project} />
          </li>
        ))}
      </ul>
    </details>
  )
}

function ActiveList({ projects }: { projects: Project[] }) {
  const active = projects.filter((project) => project.agents.length)
  const idle = projects.filter((project) => !project.agents.length)

  return (
    <>
      {!active.length && <p>エージェントはいません</p>}
      {active.map((project) => {
        const { id, name, repository, agents, worktrees } = project
        return (
          <section key={id} class="active-band">
            <div class="active-heading">
              <h3>
                <RepositoryIcon repository={repository} />
                <span class="active-project-name">{name}</span>
                <DefaultBranch project={project} />
              </h3>
              <AddAgent project={project} />
            </div>
            <ul class="agents">
              {[...Map.groupBy(agents, (agent) => agent.worktreeId).values()]
                .flat()
                .map((agent, index) => (
                  <AgentRow
                    key={agent.id}
                    agent={agent}
                    projectId={id}
                    branch={worktrees.find((tree) => tree.id === agent.worktreeId)?.branch}
                    showTime
                    first={index === 0}
                    last={index === agents.length - 1}
                  />
                ))}
            </ul>
          </section>
        )
      })}
      {idle.length > 0 && <IdleProjects projects={idle} open={!active.length} />}
    </>
  )
}

function ProjectList() {
  const state = projectsState.value
  if (state.status === 'loading')
    return (
      <p>
        <Spinner label="読み込み中" />
      </p>
    )
  if (state.status === 'error') return <p>プロジェクトを取得できません</p>
  if (!state.projects.length) return <p>プロジェクトはありません</p>
  if (listScope.value === 'active') return <ActiveList projects={state.projects} />

  return (
    <div class="project-list">
      {state.projects.map((project) => (
        <ProjectView key={project.id} project={project} movable={state.projects.length > 1} />
      ))}
    </div>
  )
}

export function Projects() {
  const heading = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)

  function scrollToFirstProject() {
    scroller.current!.scrollTop = 0
    const hiddenHeight =
      heading.current!.getBoundingClientRect().bottom -
      scroller.current!.getBoundingClientRect().top
    scrollBy(0, -hiddenHeight)
  }

  return (
    <>
      <div class="projects-heading" ref={heading}>
        <span class="list-scope view-switch mode-switch" role="group">
          {listScopes.map(([value, label, icon]) => (
            <button
              key={value}
              type="button"
              title={label}
              aria-pressed={listScope.value === value ? 'true' : 'false'}
              onClick={() => {
                setListScope(value)
                scrollToFirstProject()
              }}
            >
              <StrokeIcon path={icon} />
              <span>{label}</span>
            </button>
          ))}
        </span>
        <AddProject />
      </div>
      <div class="project-scroll" ref={scroller}>
        <ProjectList />
      </div>
    </>
  )
}
