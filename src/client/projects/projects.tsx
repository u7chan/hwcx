import { useRef, type Child } from 'hono/jsx'
import { DelegationTriggerIcon } from './delegation-trigger'
import { InfoHint } from './info-hint'
import { toggleDetails } from './toggle-details'
import { gitStates } from './git-store'
import { GitHubIcon } from './github-icon'
import { ProjectMenu } from './project-menu'
import {
  pressButtonRow,
  pressHeading,
  pressRow,
  preventTouchDefaultWhileDragging,
} from './drag-sort'
import { agentPullRequest } from './pull-request-store'
import {
  StrokeIcon,
  mergedPullRequestIconPath,
  pullRequestIconPath,
  infoIconPath,
  systemPromptOutdatedIconPath,
} from './stroke-icon'
import { computed } from 'hono/jsx/signal'
import { AgentMenu } from './agent-menu'
import { AgentInfoDialog, showAgentInfoDialog } from './agent-info'
import { BranchIcon, BranchName, currentBranch } from './branch'
import { Elapsed } from './elapsed'
import { CachePie, cacheRemaining } from './cache-pie'
import { now } from '../now-store'
import { formatFinishedTime } from './clock'
import { ProviderIcon } from './provider-icons'
import { AttentionIcon, Spinner } from './status-icon'
import { AddAgent } from './add-agent'
import { Notice } from './notice'
import { previewPorts } from '../ports/ports-store'
import { portsIconPath } from '../ports/ports'
import './projects.css'
import {
  agentHash,
  defaultBranchName,
  type Agent,
  type GitRepository,
  type Project,
} from '../../shared/project'
import { agentDisplayName, agentStatuses } from './agent-status-store'
import { chatHash } from './navigation-store'
import {
  agentFamiliesByWorktree,
  groupDisclosure,
  loadProjects,
  projectsState,
  reorderAgents,
  reorderProjects,
  type AgentFamily,
} from './projects-store'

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

function GroupSummary({ agents }: { agents: Agent[] }) {
  const states = agents.map((agent) => agentStatuses.value[agent.id]?.state)
  return (
    <span class="group-summary">
      {(states.includes('blocked') || states.includes('confirm')) && (
        <span class="group-attention">
          <AttentionIcon />
        </span>
      )}
      {states.includes('working') && <Spinner size={12} />}
      {agents.length}
    </span>
  )
}

function GroupArrow() {
  return (
    <span class="group-arrow">
      <StrokeIcon path="m9 6 6 6-6 6" size={16} />
    </span>
  )
}

function AgentRow({
  agent,
  projectId,
  branch,
  first,
  last,
  delegated = false,
  toggle,
}: {
  agent: Agent
  projectId: string
  branch?: string
  first: boolean
  last: boolean
  delegated?: boolean
  toggle?: Child
}) {
  const href = agentHash(projectId, agent.id)
  const name = agentDisplayName(agent)
  const pr = computed(() => (delegated ? null : agentPullRequest(agent.id))).value
  const infoDialog = useRef<HTMLDialogElement>(null)
  const {
    state: status,
    waitingTrigger,
    sinceMs,
    cacheExpiresAt,
    systemPromptOutdated,
  } = computed(() => agentStatuses.value[agent.id]).value ?? {}
  const ports = computed(() => [
    ...new Set(
      previewPorts.value?.ports
        .filter((port) => port.agentId === agent.id)
        .map((port) => port.port),
    ),
  ]).value
  return (
    <div
      class="agent-row"
      onPointerDown={(event: PointerEvent) =>
        pressRow(event, (ids) => reorderAgents(projectId, ids))
      }
    >
      {toggle}
      <a
        class="agent"
        href={href}
        draggable={false}
        aria-current={computed(() => chatHash.value === href).value ? 'page' : undefined}
      >
        <ProviderIcon id={agent.provider} />
        <span class="agent-label">
          <span class="agent-name">{name}</span>
          {branch && (
            <AgentBranch projectId={projectId} treeId={agent.worktreeId} branch={branch} />
          )}
        </span>
        {systemPromptOutdated && (
          <span class="agent-prompt-outdated">
            <StrokeIcon path={systemPromptOutdatedIconPath} size={14} strokeWidth={2} />
          </span>
        )}
        {ports.length > 0 && (
          <span class="agent-ports">
            <StrokeIcon path={portsIconPath} size={12} />
            <span>{ports.length > 1 ? ports.length : ports[0]}</span>
          </span>
        )}
        {cacheExpiresAt && <AgentCache expiresAt={cacheExpiresAt} />}
        {pr && (
          <span class="agent-pr" data-merged={String(pr.mergedAtMs !== null)}>
            <StrokeIcon
              path={pr.mergedAtMs !== null ? mergedPullRequestIconPath : pullRequestIconPath}
              size={16}
              strokeWidth={2.2}
            />
            <span>#{pr.number}</span>
          </span>
        )}
        {sinceMs && (
          <span class="agent-time" data-status={status}>
            {status === 'working' ? <Elapsed sinceMs={sinceMs} /> : formatFinishedTime(sinceMs)}
          </span>
        )}
        {status && visibleStatuses.has(status) && (
          <span class="agent-status" data-status={status}>
            {status === 'working' && <Spinner size={delegated ? 12 : 14} />}
            {(status === 'blocked' || status === 'confirm') && <AttentionIcon />}
            {agent.paused ? (
              <StrokeIcon path="M6 6h12v12H6z" size={16} />
            ) : (
              statusLabels[status] && <span class="agent-status-label">{statusLabels[status]}</span>
            )}
          </span>
        )}
      </a>
      {waitingTrigger && (
        <span class="agent-waiting">
          <InfoHint
            details={() => (waitingTrigger === 'pullRequest' ? 'PR 作成待ち' : '作業完了待ち')}
          >
            {() => <DelegationTriggerIcon trigger={waitingTrigger} size={18} />}
          </InfoHint>
        </span>
      )}
      <AgentMenu
        worktreeId={agent.worktreeId}
        projectId={projectId}
        agentId={agent.id}
        name={name}
        notificationsDisabled={agent.notificationsDisabled}
        busy={status === 'working'}
        restartable={!status || !unrestartableStatuses.has(status)}
        primaryActions={[
          {
            label: 'エージェント情報',
            iconPath: infoIconPath,
            onSelect: () => showAgentInfoDialog(infoDialog.current, agent.id, name),
          },
        ]}
        first={first}
        last={last}
      />
      <AgentInfoDialog
        dialogRef={infoDialog}
        projectId={projectId}
        agentId={agent.id}
        worktreeId={agent.worktreeId}
      />
    </div>
  )
}

function AgentFamilyItem({
  family: { root, delegated },
  projectId,
  branch,
  first,
  last,
}: {
  family: AgentFamily
  projectId: string
  branch?: string
  first: boolean
  last: boolean
}) {
  const { expanded, toggle } = groupDisclosure('agent-' + root.id)
  return (
    <li data-drag-id={root.id}>
      <AgentRow
        toggle={
          delegated.length ? (
            <button class="family-toggle" aria-expanded={String(expanded)} onClick={toggle}>
              <GroupArrow />
              <span class="toggle-label">{agentDisplayName(root)} の子エージェント</span>
              {!expanded && <GroupSummary agents={delegated} />}
            </button>
          ) : undefined
        }
        agent={root}
        projectId={projectId}
        branch={branch}
        first={first}
        last={last}
      />
      {delegated.length > 0 && (
        <div class="agent-group" inert={!expanded}>
          <ul class="delegated-agents">
            {delegated.map((agent, index) => (
              <li key={agent.id} data-drag-id={agent.id}>
                <AgentRow
                  agent={agent}
                  projectId={projectId}
                  first={index === 0}
                  last={index === delegated.length - 1}
                  delegated
                />
              </li>
            ))}
          </ul>
        </div>
      )}
    </li>
  )
}

function IdleProjects({
  projects,
  open,
  reorder,
}: {
  projects: Project[]
  open: boolean
  reorder: (ids: string[]) => Promise<void>
}) {
  return (
    <details class="idle-projects" open={open}>
      <summary onClick={toggleDetails}>
        <StrokeIcon path="m9 6 6 6-6 6" size={16} />
        ほかのプロジェクト
      </summary>
      <ul>
        {projects.map((project) => {
          const mainTree = project.worktrees.find((tree) => tree.id === 'main')
          const mainBranch = mainTree
            ? currentBranch(project.id, 'main', mainTree.branch)
            : undefined
          const defaultBranch =
            gitStates.value[project.id]?.defaultBranch ?? defaultBranchName(project)
          const nonDefaultBranch =
            mainBranch && defaultBranch && mainBranch !== defaultBranch ? mainBranch : undefined
          return (
            <li
              key={project.id}
              data-drag-id={project.id}
              onPointerDown={(event: PointerEvent) => pressHeading(event, reorder)}
              onTouchMove={preventTouchDefaultWhileDragging}
              onContextMenu={(event: Event) => event.preventDefault()}
            >
              <RepositoryIcon repository={project.repository} />
              <span class="agent-label">
                <span class="active-project-name">{project.name}</span>
                {nonDefaultBranch && (
                  <span class="agent-branch">
                    <BranchIcon worktreeId="main" />
                    <BranchName branch={nonDefaultBranch} />
                  </span>
                )}
              </span>
              <span class="active-git-count">
                <GitCount projectId={project.id} />
              </span>
              <AddAgent project={project} />
              <ProjectMenu project={project} />
            </li>
          )
        })}
      </ul>
    </details>
  )
}

function ActiveList({ projects }: { projects: Project[] }) {
  const active = projects.filter((project) => project.agents.length)
  const idle = projects.filter((project) => !project.agents.length)

  const reorderActive = (ids: string[]) =>
    reorderProjects([...ids, ...idle.map((project) => project.id)])
  const reorderIdle = (ids: string[]) =>
    reorderProjects([...active.map((project) => project.id), ...ids])

  return (
    <>
      {!active.length && <p>エージェントはいません</p>}
      <div class="active-list">
        {active.map((project) => {
          const { id, name, repository, agents, worktrees } = project
          const { expanded, toggle } = groupDisclosure('project-' + id)
          const branchOf = (treeId: string) => worktrees.find((tree) => tree.id === treeId)?.branch
          const allOnMain = agents.every((agent) => agent.worktreeId === 'main')
          const headingBranch = allOnMain ? branchOf('main') : undefined
          const families = agentFamiliesByWorktree(agents).flat()
          const git = gitStates.value[id]
          const showsProjectCount =
            !!git?.error ||
            !headingBranch ||
            currentBranch(id, 'main', headingBranch) !== git?.defaultBranch
          return (
            <section key={id} class="active-band" data-drag-id={id}>
              <div class="active-heading">
                <h3>
                  <button
                    class="project-toggle"
                    aria-expanded={String(expanded)}
                    onClick={toggle}
                    onPointerDown={(event: PointerEvent) => pressButtonRow(event, reorderActive)}
                    onTouchMove={preventTouchDefaultWhileDragging}
                    onContextMenu={(event: Event) => event.preventDefault()}
                  >
                    <GroupArrow />
                    <RepositoryIcon repository={repository} />
                    <span class="active-project-name">{name}</span>
                    {headingBranch && (
                      <AgentBranch projectId={id} treeId="main" branch={headingBranch} />
                    )}
                    {showsProjectCount && (
                      <span class="active-git-count">
                        <GitCount projectId={id} />
                      </span>
                    )}
                    {!expanded && <GroupSummary agents={agents} />}
                  </button>
                </h3>
                <AddAgent project={project} />
                <ProjectMenu project={project} />
              </div>
              <div class="agent-group" inert={!expanded}>
                <ul class="agents">
                  {families.map((family, index) => (
                    <AgentFamilyItem
                      key={family.root.id}
                      family={family}
                      projectId={id}
                      branch={headingBranch ? undefined : branchOf(family.root.worktreeId)}
                      first={index === 0}
                      last={index === families.length - 1}
                    />
                  ))}
                </ul>
              </div>
            </section>
          )
        })}
      </div>
      {idle.length > 0 && (
        <IdleProjects projects={idle} open={!active.length} reorder={reorderIdle} />
      )}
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
  if (state.status === 'error')
    return (
      <Notice icon="failed" text="プロジェクトを取得できません">
        <button type="button" onClick={() => void loadProjects()}>
          再試行
        </button>
      </Notice>
    )
  if (!state.projects.length) return <p>プロジェクトはありません</p>
  return <ActiveList projects={state.projects} />
}

export function Projects() {
  return (
    <>
      <div class="project-scroll">
        <ProjectList />
      </div>
    </>
  )
}
