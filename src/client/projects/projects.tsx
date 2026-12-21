import { toggleDetails } from './toggle-details'
import { gitStates, updateGit } from './git-store'
import { GitHubIcon } from './github-icon'
import { ProjectMenu } from './project-menu'
import { DragGrip, pressProject } from './drag-sort'
import { StrokeIcon, fetchIconPath, pullIconPath } from './stroke-icon'
import { useRef } from 'hono/jsx'
import { computed } from 'hono/jsx/signal'
import { AddProject } from './add-project'
import { AgentMenu } from './agent-menu'
import { InfoHint } from './info-hint'
import { MiddleEllipsis } from './middle-ellipsis'
import { BranchIcon, BranchName, currentBranch } from './branch'
import { Elapsed } from './elapsed'
import { CachePie, cacheRemaining } from './cache-pie'
import { now } from '../usage/usage-store'
import { formatFinishedTime } from './clock'
import { ProviderIcon } from './provider-icons'
import { AttentionIcon, Spinner } from './status-icon'
import { AddAgent } from './add-agent'
import './projects.css'
import type { BranchSync, GitRepository, Project, Worktree, Agent } from '../../shared/project'
import { agentDisplayName, agentStatuses } from './agent-status-store'
import { agentHash, currentHash } from './navigation-store'
import {
  agentIconPath,
  listScope,
  listScopes,
  projectsState,
  reorderAgents,
  setListScope,
} from './projects-store'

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
    <svg aria-hidden="true" viewBox="0 .113 91.887 91.887" fill="currentColor">
      <path d="M90.156 41.965 50.036 1.848a5.92 5.92 0 0 0-8.372 0l-8.328 8.332 10.566 10.566a7.03 7.03 0 0 1 7.23 1.684 7.03 7.03 0 0 1 1.669 7.277l10.187 10.184a7.03 7.03 0 0 1 7.278 1.672 7.04 7.04 0 0 1 0 9.957 7.05 7.05 0 0 1-9.965 0 7.04 7.04 0 0 1-1.528-7.66l-9.5-9.497V59.36a7.04 7.04 0 0 1 1.86 11.29 7.04 7.04 0 0 1-9.957 0 7.04 7.04 0 0 1 0-9.958 7.1 7.1 0 0 1 2.304-1.539V33.926a7.05 7.05 0 0 1-3.82-9.234l-10.418-10.42L1.73 41.777a5.925 5.925 0 0 0 0 8.371L41.852 90.27a5.925 5.925 0 0 0 8.37 0l39.934-39.934a5.925 5.925 0 0 0 0-8.371" />
    </svg>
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
  tree: Worktree
  branch: string
}) {
  const state = gitStates.value[projectId]
  const sync = state?.branches?.find((item) => item.id === tree.id)?.sync
  return (
    <InfoHint
      copyValue={branch}
      details={() =>
        !state?.hasRemote && !state?.error ? (
          <span class="git-actions">
            <span>{state?.hasRemote === false ? 'Local repository' : <Spinner />}</span>
          </span>
        ) : (
          <span class="git-actions">
            <span>{state?.busy ? <Spinner /> : (state?.error ?? upstreamLabel(sync))}</span>
            <button
              type="button"
              disabled={!!state?.busy}
              onClick={() => void updateGit(projectId, 'fetch')}
            >
              <StrokeIcon size={16} path={fetchIconPath} />
              Fetch
            </button>
            <button
              type="button"
              disabled={!tree.available || !!state?.busy || !sync || sync.gone || !sync.behind}
              onClick={() => void updateGit(projectId, 'pull', { ...tree, branch })}
            >
              <StrokeIcon size={16} path={pullIconPath} />
              Pull
            </button>
          </span>
        )
      }
    >
      {() => (
        <>
          <BranchIcon worktreeId={tree.id} />
          <BranchName branch={branch} />
          <GitCount projectId={projectId} treeId={tree.id} />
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

function AgentBranch({
  projectId,
  treeId,
  branch,
}: {
  projectId: string
  treeId: string
  branch: string
}) {
  return (
    <span class="agent-branch">
      <BranchIcon worktreeId={treeId} />
      <BranchName branch={currentBranch(projectId, treeId, branch)} />
      {!gitStates.value[projectId]?.error && <GitCount projectId={projectId} treeId={treeId} />}
    </span>
  )
}

function AgentCache({ expiresAt }: { expiresAt: number }) {
  const { remainingMinutes, remainingPercent, tone } = cacheRemaining(expiresAt, now.value)
  if (tone === 'expired') return null
  return (
    <span class="agent-cache" data-tone={tone}>
      <CachePie remainingPercent={remainingPercent} size={12} />
      {remainingMinutes}m
    </span>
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
  const name = agentDisplayName(agent)
  const {
    state: status,
    sinceMs,
    cacheExpiresAt,
  } = computed(() => agentStatuses.value[agent.id]).value ?? {}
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
            <AgentBranch projectId={projectId} treeId={agent.worktreeId} branch={branch} />
          )}
        </span>
        {cacheExpiresAt && <AgentCache expiresAt={cacheExpiresAt} />}
        {showTime && sinceMs && (
          <span class="agent-time" data-status={status}>
            {status === 'working' ? <Elapsed sinceMs={sinceMs} /> : formatFinishedTime(sinceMs)}
          </span>
        )}
        {status && visibleStatuses.has(status) && (
          <span class="agent-status" data-status={status}>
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
  const agentGroups = Map.groupBy(agents, (agent) => agent.worktreeId)
  const mainTree = worktrees.find((tree) => tree.id === 'main')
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
            {mainTree && !agentGroups.has('main') && (
              <p class="repository">
                <AgentBranch projectId={project.id} treeId="main" branch={mainTree.branch} />
              </p>
            )}
          </div>
        </div>
        <ProjectMenu project={project} />
      </div>
      <section class="agent-panel">
        <h4>
          <span class="agent-panel-title">
            <StrokeIcon path={agentIconPath} size={18} />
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

function IdleProjects({ projects, open }: { projects: Project[]; open: boolean }) {
  return (
    <details class="idle-projects" open={open}>
      <summary onClick={toggleDetails}>
        <StrokeIcon path="m9 6 6 6-6 6" size={16} />
        ほかのプロジェクト
      </summary>
      <ul>
        {projects.map((project) => (
          <li key={project.id}>
            <RepositoryIcon repository={project.repository} />
            <span class="active-project-name">{project.name}</span>
            <span class="active-git-count">
              <GitCount projectId={project.id} />
            </span>
            <AddAgent project={project} />
            <ProjectMenu project={project} />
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
        const branchOf = (treeId: string) => worktrees.find((tree) => tree.id === treeId)?.branch
        const treeIds = new Set(agents.map((agent) => agent.worktreeId))
        const [treeId = ''] = treeIds
        const sharedBranch = treeIds.size === 1 ? branchOf(treeId) : undefined
        const git = gitStates.value[id]
        const showsProjectCount =
          !!git?.error ||
          !sharedBranch ||
          currentBranch(id, treeId, sharedBranch) !== git?.defaultBranch
        return (
          <section key={id} class="active-band">
            <div class="active-heading">
              <h3>
                <RepositoryIcon repository={repository} />
                <span class="active-project-name">{name}</span>
                {sharedBranch && (
                  <AgentBranch projectId={id} treeId={treeId} branch={sharedBranch} />
                )}
                {showsProjectCount && (
                  <span class="active-git-count">
                    <GitCount projectId={id} />
                  </span>
                )}
              </h3>
              <AddAgent project={project} />
              <ProjectMenu project={project} />
            </div>
            <ul class="agents">
              {[...Map.groupBy(agents, (agent) => agent.worktreeId).values()]
                .flat()
                .map((agent, index) => (
                  <AgentRow
                    key={agent.id}
                    agent={agent}
                    projectId={id}
                    branch={sharedBranch ? undefined : branchOf(agent.worktreeId)}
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
        <Spinner />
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

function ListScopeSwitch({ onSwitch }: { onSwitch: () => void }) {
  return (
    <span class="list-scope view-switch mode-switch" role="group">
      {listScopes.map(([value, label, icon]) => (
        <button
          key={value}
          type="button"
          aria-pressed={listScope.value === value ? 'true' : 'false'}
          onClick={() => {
            setListScope(value)
            onSwitch()
          }}
        >
          <StrokeIcon path={icon} />
          <span>{label}</span>
        </button>
      ))}
    </span>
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
        <ListScopeSwitch onSwitch={scrollToFirstProject} />
        <AddProject />
      </div>
      <div class="project-scroll" ref={scroller}>
        <ProjectList />
      </div>
    </>
  )
}
