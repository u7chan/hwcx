import { showDialog } from '../dialog'
import { ToggleSwitch } from '../toggle-switch'
import { Spinner } from './status-icon'
import { useRef, useState } from 'hono/jsx'
import type { AgentWorktreeBranch, UncommittedChanges } from '../../shared/project'
import { branchMergeStatus } from './git-cleanup'
import { OptionsMenu, SlidSubmenu, Submenu } from './options-menu'
import { slideAgent } from './slide-items'
import { slideMenu } from './slide-menu'
import {
  StrokeIcon,
  bellIconPath,
  refreshIconPath,
  settingsIconPath,
  trashIconPath,
} from './stroke-icon'
import { CloseDelegatedAgents, isClosableTogether } from './close-delegated-agents'
import { dissolveAgents } from './dissolve-agents'
import { openAgentSettings } from './agent-settings-store'
import { ProviderIcon } from './provider-icons'
import { agentDisplayName, agentStatuses, keepStatusesWhileClosing } from './agent-status-store'
import { notificationsOn } from '../settings/notifications-store'
import { readLastChoice, saveLastChoice } from '../settings/last-choices-store'
import { loadRemoteMcpServers } from '../settings/remote-mcp-store'
import {
  agentIconPath,
  closeAgent,
  delegatedAgentsOf,
  isDelegated,
  loadAgentWorktreeBranch,
  loadUncommittedChanges,
  moveAgent,
  projectsState,
  pauseAgent,
  startAgent,
  restartAgent,
  restartingAgentIds,
  setAgentNotifications,
  startingAgentIds,
} from './projects-store'
import type { MoveDestination } from './projects-store'

const nextAgentChoiceKey = 'add-agent-after-removal'

const moves: { destination: MoveDestination; label: string; icon: string }[] = [
  { destination: 'top', label: '一番上', icon: 'M5 4h14M12 20V9m-5 5 5-5 5 5' },
  { destination: 'up', label: '1つ上', icon: 'M12 19V5m-6 6 6-6 6 6' },
  { destination: 'down', label: '1つ下', icon: 'M12 5v14m-6-6 6 6 6-6' },
  { destination: 'bottom', label: '一番下', icon: 'M5 20h14M12 4v11m-5-5 5 5 5-5' },
]

type PrimaryAction = {
  label: string
  iconPath: string
  disabled?: boolean
  onSelect: () => void
}

export function AgentMenu({
  projectId,
  agentId,
  worktreeId,
  name,
  notificationsDisabled,
  busy,
  restartable,
  primaryActions = [],
  first = true,
  last = true,
}: {
  projectId: string
  agentId: string
  worktreeId: string
  name: string
  notificationsDisabled?: boolean
  busy: boolean
  restartable: boolean
  primaryActions?: PrimaryAction[]
  first?: boolean
  last?: boolean
}) {
  const [error, setError] = useState('')
  const [deleting, setDeleting] = useState(false)
  const [branchInfo, setBranchInfo] = useState<AgentWorktreeBranch | null>(null)
  const [loadingWorktree, setLoadingWorktree] = useState(false)
  const [deleteBranch, setDeleteBranch] = useState(false)
  const [changes, setChanges] = useState<UncommittedChanges | null>(null)
  const [discardsChanges, setDiscardsChanges] = useState(false)
  const [prefersNextAgent, setPrefersNextAgent] = useState(false)
  const [submenu, setSubmenu] = useState<'move' | 'agent' | null>(null)
  const linked = worktreeId !== 'main'
  const project =
    projectsState.value.status === 'ready'
      ? projectsState.value.projects.find((item) => item.id === projectId)
      : undefined
  const agent = project?.agents.find((agent) => agent.id === agentId)
  const isolation = agent?.isolation
  const paused = agent?.paused
  const delegated = !!agent && isDelegated(agent, project?.agents ?? [])
  const delegatedAgents = delegatedAgentsOf(agentId, project?.agents ?? [])
  const worktreeAgents = project?.agents.filter((agent) => agent.worktreeId === worktreeId) ?? []
  const sharingAgentIds = worktreeAgents.map((agent) => agent.id).filter((id) => id !== agentId)
  const closingShared = deleting && sharingAgentIds.length > 0
  const leavesProjectEmpty = deleting && worktreeAgents.length === project?.agents.length
  const closingBusy =
    busy ||
    (closingShared && sharingAgentIds.some((id) => agentStatuses.value[id]?.state === 'working'))
  const [saving, setSaving] = useState(false)
  const hasChanges = deleting && !!changes?.count
  const submitDisabled =
    saving ||
    (deleting && loadingWorktree) ||
    (hasChanges && (changes?.containsRepository || !discardsChanges))
  const movable = !first || !last
  const [warning, setWarning] = useState('')
  const worktreeRequest = useRef(0)
  const menu = useRef<HTMLDivElement>(null)
  const close = useRef<HTMLDialogElement>(null)
  const closeDelegated = useRef<HTMLDialogElement>(null)
  const [closingDelegatedIds, setClosingDelegatedIds] = useState<string[]>([])

  function open(dialog: HTMLDialogElement | null) {
    menu.current?.hidePopover()
    setWarning('')
    setError('')
    showDialog(dialog)
  }

  const moveItems = moves.map(({ destination, label, icon }) => (
    <button
      key={destination}
      type="button"
      disabled={destination === 'top' || destination === 'up' ? first : last}
      onClick={() => {
        menu.current!.hidePopover()
        slideAgent(
          menu.current!.closest('li')!,
          () => void moveAgent(projectId, agentId, destination),
        )
      }}
    >
      <StrokeIcon path={icon} />
      {label}
    </button>
  ))

  const closeButton = (label: string) => (
    <button
      type="button"
      class="danger"
      onClick={() => {
        worktreeRequest.current++
        setDeleting(false)
        setBranchInfo(null)
        setDeleteBranch(false)
        setLoadingWorktree(false)
        open(close.current)
      }}
    >
      <StrokeIcon path="M12 2v10M18.36 6.64a9 9 0 1 1-12.73 0" />
      {label}
    </button>
  )

  const submenus = {
    move: { label: '移動', items: moveItems },
    agent: {
      label: 'エージェント',
      items: (
        <>
          <button
            type="button"
            disabled={
              startingAgentIds.value.has(agentId) ||
              restartingAgentIds.value.has(agentId) ||
              (!paused && !restartable)
            }
            onClick={() => {
              menu.current?.hidePopover()
              void (paused ? startAgent(agentId) : pauseAgent(agentId))
            }}
          >
            <StrokeIcon path={paused ? 'M6 4l14 8-14 8V4Z' : 'M6 6h12v12H6z'} />
            {paused ? '起動' : '停止'}
          </button>
          {!paused && (
            <button
              type="button"
              disabled={
                !restartable ||
                restartingAgentIds.value.has(agentId) ||
                startingAgentIds.value.has(agentId)
              }
              onClick={() => {
                menu.current?.hidePopover()
                void restartAgent(agentId)
              }}
            >
              <StrokeIcon path={refreshIconPath} />
              再起動
            </button>
          )}
          {agent && !paused && !isolation && (
            <button
              type="button"
              disabled={
                !restartable ||
                restartingAgentIds.value.has(agentId) ||
                startingAgentIds.value.has(agentId)
              }
              onClick={() => {
                menu.current?.hidePopover()
                void openAgentSettings(agent)
              }}
            >
              <StrokeIcon path={settingsIconPath} />
              設定を変更
            </button>
          )}
          {delegatedAgents.length > 0 && (
            <button
              type="button"
              class="danger"
              disabled={!delegatedAgents.some(isClosableTogether)}
              onClick={() => {
                setClosingDelegatedIds(
                  delegatedAgents.filter(isClosableTogether).map(({ id }) => id),
                )
                open(closeDelegated.current)
              }}
            >
              <StrokeIcon path="M4 5h16M4 12h8M4 19h8M16 13l5 5M21 13l-5 5" />
              委譲先をまとめて終了
            </button>
          )}
          {!delegated && closeButton('終了')}
        </>
      ),
    },
  }
  const slideTo = (name: keyof typeof submenus) =>
    slideMenu(menu.current!, 'submenu', () => setSubmenu(name))
  const rows = Math.max(
    1 +
      primaryActions.length +
      [movable, delegated || linked, notificationsOn.value].filter(Boolean).length,
    1 +
      Math.max(
        movable ? moves.length : 0,
        (paused ? 1 : isolation ? 2 : 3) +
          [!delegated, delegatedAgents.length].filter(Boolean).length,
      ),
  )

  return (
    <span class="dialog-group">
      <OptionsMenu
        triggerClass="agent-options"
        menuHeight={rows * 44 + 24}
        menuRef={menu}
        onOpen={() => setSubmenu(null)}
      >
        {submenu ? (
          <SlidSubmenu
            label={submenus[submenu].label}
            onBack={() => slideMenu(menu.current!, 'parent', () => setSubmenu(null))}
          >
            {submenus[submenu].items}
          </SlidSubmenu>
        ) : (
          <>
            {primaryActions.map(({ label, iconPath, disabled, onSelect }) => (
              <button
                key={label}
                type="button"
                disabled={disabled}
                onClick={() => {
                  menu.current?.hidePopover()
                  onSelect()
                }}
              >
                <StrokeIcon path={iconPath} />
                {label}
              </button>
            ))}
            {notificationsOn.value && (
              <ToggleSwitch
                label={
                  <>
                    <StrokeIcon path={bellIconPath} />
                    通知
                  </>
                }
                on={!notificationsDisabled}
                onChange={(on) => void setAgentNotifications(agentId, on)}
              />
            )}
            {movable && (
              <Submenu
                icon={<StrokeIcon path="M7 20V4M3 8l4-4 4 4M17 4v16m-4-4 4 4 4-4" />}
                label={submenus.move.label}
                onSlide={() => slideTo('move')}
              >
                {submenus.move.items}
              </Submenu>
            )}
            <Submenu
              icon={<StrokeIcon path={agentIconPath} />}
              label={submenus.agent.label}
              onSlide={() => slideTo('agent')}
            >
              {submenus.agent.items}
            </Submenu>
            {delegated && closeButton('エージェントを終了')}
            {linked && !delegated && (
              <button
                type="button"
                class="danger"
                onClick={() => {
                  const sequence = ++worktreeRequest.current
                  setDeleting(true)
                  setBranchInfo(null)
                  setDeleteBranch(false)
                  setChanges(null)
                  setDiscardsChanges(false)
                  setPrefersNextAgent(readLastChoice(nextAgentChoiceKey) === 'on')
                  setLoadingWorktree(true)
                  open(close.current)
                  void Promise.all([
                    loadAgentWorktreeBranch(agentId),
                    loadUncommittedChanges(agentId),
                  ]).then(([info, uncommitted]) => {
                    if (worktreeRequest.current !== sequence) return
                    setBranchInfo(info)
                    setChanges(uncommitted)
                    setDeleteBranch(!!info?.branch && info.merged)
                    setLoadingWorktree(false)
                  })
                }}
              >
                <StrokeIcon path={trashIconPath} />
                ワークツリーを削除
              </button>
            )}
          </>
        )}
      </OptionsMenu>
      {delegatedAgents.length > 0 && (
        <CloseDelegatedAgents
          dialogRef={closeDelegated}
          projectId={projectId}
          delegatedAgents={delegatedAgents}
          closingIds={closingDelegatedIds}
        />
      )}
      <dialog
        class="agent-dialog"
        ref={close}
        onClose={() => {
          worktreeRequest.current++
        }}
        onCancel={(event: Event) => {
          if (saving) event.preventDefault()
        }}
      >
        <form
          onSubmit={async (event) => {
            event.preventDefault()
            if (submitDisabled) return
            setSaving(true)
            const removingBranch =
              deleting && deleteBranch && branchInfo?.branch ? branchInfo.branch : undefined
            const addsNextAgent = leavesProjectEmpty && prefersNextAgent
            if (addsNextAgent) void loadRemoteMcpServers()
            const closingIds = deleting ? [agentId, ...sharingAgentIds] : [agentId]
            const result = await keepStatusesWhileClosing(closingIds, () =>
              closeAgent(
                projectId,
                agentId,
                () => {
                  close.current?.close()
                  return dissolveAgents(closingIds)
                },
                {
                  confirmed: warning || (closingBusy ? 'working' : ''),
                  deleteWorktree: deleting ? worktreeId : undefined,
                  deleteBranch: removingBranch,
                  forceDeleteBranch: removingBranch ? !branchInfo?.merged : undefined,
                  discardChanges: hasChanges ? changes?.fingerprint : undefined,
                  sharingAgentIds: deleting ? sharingAgentIds : undefined,
                  addsNextAgent,
                },
              ),
            )
            if (deleting && result.error) {
              const [latestBranch, latest] = await Promise.all([
                loadAgentWorktreeBranch(agentId),
                loadUncommittedChanges(agentId),
              ])
              if (latest?.fingerprint !== changes?.fingerprint) setDiscardsChanges(false)
              setChanges(latest)
              if (latestBranch) {
                if (
                  latestBranch.branch !== branchInfo?.branch ||
                  latestBranch.merged !== branchInfo.merged
                )
                  setDeleteBranch(!!latestBranch.branch && latestBranch.merged)
                setBranchInfo(latestBranch)
              }
            }
            setSaving(false)
            setWarning(result.warning ?? '')
            setError(result.error)
          }}
        >
          <strong>{deleting ? 'ワークツリーを削除' : 'エージェントを終了'}</strong>
          <div class="dialog-body">
            {deleting ? (
              <>
                {closingShared ? (
                  <>
                    <span>
                      {worktreeAgents.length}
                      つのエージェントがこのワークツリーを使っています。すべて終了して削除しますか？
                    </span>
                    <div class="closing-agents">
                      {worktreeAgents.map((agent) => (
                        <div key={agent.id}>
                          <ProviderIcon id={agent.provider} />
                          <span>{agentDisplayName(agent)}</span>
                        </div>
                      ))}
                    </div>
                  </>
                ) : (
                  <span>「{name}」を終了して、次のワークツリーを削除しますか？</span>
                )}
                <code>{worktreeId}</code>
                {loadingWorktree ? (
                  <small>
                    <Spinner />
                  </small>
                ) : (
                  branchInfo?.branch &&
                  (branchInfo.noCommits ? (
                    <small class="close-branch-notice">
                      ブランチ <code>{branchInfo.branch}</code> も削除されます
                    </small>
                  ) : (
                    <div class="close-option">
                      <ToggleSwitch
                        label="ブランチも削除"
                        on={deleteBranch}
                        disabled={saving}
                        onChange={setDeleteBranch}
                      />
                      <small class="close-branch-meta">
                        <code>{branchInfo.branch}</code>
                        <span class="cleanup-badge" data-tone={branchMergeStatus(branchInfo).tone}>
                          {branchMergeStatus(branchInfo).label}
                        </span>
                      </small>
                      {deleteBranch && !branchInfo.merged && (
                        <span role="alert">未マージのコミットも削除されます</span>
                      )}
                    </div>
                  ))
                )}
                {hasChanges && changes && (
                  <div class="close-option">
                    <span class="uncommitted-heading">
                      未コミットの変更
                      <span class="cleanup-badge" data-tone="dirty">
                        {changes.count}件
                      </span>
                    </span>
                    <ul class="uncommitted-paths">
                      {changes.paths.map((path) => (
                        <li key={path}>
                          <code>{path}</code>
                        </li>
                      ))}
                      {changes.count > changes.paths.length && (
                        <li>ほか {changes.count - changes.paths.length}件</li>
                      )}
                    </ul>
                    {changes.containsRepository ? (
                      <small>
                        サブモジュールや別の Git リポジトリを含むため、変更を破棄して削除できません
                      </small>
                    ) : (
                      <ToggleSwitch
                        label="変更を破棄して削除"
                        on={discardsChanges}
                        disabled={saving}
                        onChange={setDiscardsChanges}
                      />
                    )}
                    {discardsChanges && <span role="alert">破棄した変更は元に戻せません</span>}
                  </div>
                )}
                <small>Git 管理外のファイルも削除されます</small>
                {leavesProjectEmpty && !loadingWorktree && (
                  <div class="close-option">
                    <ToggleSwitch
                      label="続けてエージェントを作成"
                      on={prefersNextAgent}
                      disabled={saving}
                      onChange={(on) => {
                        setPrefersNextAgent(on)
                        saveLastChoice(nextAgentChoiceKey, on ? 'on' : 'off')
                      }}
                    />
                  </div>
                )}
              </>
            ) : (
              <>
                <span>「{name}」を終了しますか？</span>
                <small>
                  {isolation?.agentCreatesFolder
                    ? '端末と隔離環境を終了し、会話と一緒に一覧から削除します。仮フォルダーは空の場合だけ削除します'
                    : isolation
                      ? `端末と隔離環境を終了し、会話と一緒に一覧から削除します。${isolation.folder} は残ります`
                      : '端末を終了し、一覧から削除します'}
                </small>
              </>
            )}
            {warning === 'blocked' ? (
              <span role="alert">入力待ちです。回答せずに終了しますか？</span>
            ) : (
              (closingBusy || warning === 'working') && (
                <span role="alert">実行中の作業が中断されます</span>
              )
            )}
          </div>
          {error && <small role="alert">{error}</small>}
          <footer>
            <button type="button" disabled={saving} onClick={() => close.current?.close()}>
              キャンセル
            </button>
            <button class="danger" disabled={submitDisabled}>
              {saving && <Spinner />}
              {deleting ? '削除' : '終了'}
            </button>
          </footer>
        </form>
      </dialog>
    </span>
  )
}
