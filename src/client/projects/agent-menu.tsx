import { copyAgentId } from './messaging-store'
import { showDialog } from '../dialog'
import { ToggleSwitch } from '../toggle-switch'
import { Spinner } from './status-icon'
import { useRef, useState } from 'hono/jsx'
import type { AgentWorktreeBranch } from '../../shared/project'
import { branchMergeStatus } from './git-cleanup'
import { OptionsMenu } from './options-menu'
import { slideAgent } from './slide-items'
import { slideMenu } from './slide-menu'
import { StrokeIcon, bellIconPath } from './stroke-icon'
import { notificationsOn } from '../settings/notifications-store'
import {
  closeAgent,
  loadAgentWorktreeBranch,
  moveAgent,
  renameAgent,
  restartAgent,
  restartingAgentIds,
  setAgentNotifications,
  startingAgentIds,
} from './projects-store'
import type { MoveDestination } from './projects-store'

async function dissolveAgent(id: string) {
  const row = document.querySelector<HTMLElement>(`.agents > li[data-drag-id="${CSS.escape(id)}"]`)
  if (!row || !matchMedia('(prefers-reduced-motion: no-preference)').matches) return
  const onlyRow = row.parentElement?.children.length === 1
  const target = (onlyRow && row.closest<HTMLElement>('.agent-group, .active-band')) || row
  target.inert = true
  target.style.setProperty('--dissolve-height', `${target.offsetHeight}px`)
  target.classList.add('dissolving')
  const animation = target
    .getAnimations()
    .find((item) => item instanceof CSSAnimation && item.animationName === 'agent-collapse')
  await animation?.finished.catch(() => {})
}

const moves: { destination: MoveDestination; label: string; icon: string }[] = [
  { destination: 'top', label: '一番上', icon: 'M5 4h14M12 20V9m-5 5 5-5 5 5' },
  { destination: 'up', label: '1つ上', icon: 'M12 19V5m-6 6 6-6 6 6' },
  { destination: 'down', label: '1つ下', icon: 'M12 5v14m-6-6 6 6 6-6' },
  { destination: 'bottom', label: '一番下', icon: 'M5 20h14M12 4v11m-5-5 5 5 5-5' },
]

export function AgentMenu({
  projectId,
  agentId,
  worktreeId,
  name,
  notificationsDisabled,
  busy,
  restartable,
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
  first?: boolean
  last?: boolean
}) {
  const [error, setError] = useState('')
  const [deleting, setDeleting] = useState(false)
  const [branchInfo, setBranchInfo] = useState<AgentWorktreeBranch | null>(null)
  const [loadingBranch, setLoadingBranch] = useState(false)
  const [deleteBranch, setDeleteBranch] = useState(false)
  const [choosingMove, setChoosingMove] = useState(false)
  const linked = worktreeId !== 'main'
  const movable = !first || !last
  const [warning, setWarning] = useState('')
  const [saving, setSaving] = useState(false)
  const branchRequest = useRef(0)
  const input = useRef<HTMLInputElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const rename = useRef<HTMLDialogElement>(null)
  const close = useRef<HTMLDialogElement>(null)

  function open(dialog: HTMLDialogElement | null) {
    menu.current?.hidePopover()
    setWarning('')
    setError('')
    if (input.current) input.current.value = name
    showDialog(dialog)
  }

  return (
    <span class="dialog-group">
      <OptionsMenu
        triggerClass="agent-options"
        menuHeight={200 + 44 * [movable, linked, notificationsOn.value].filter(Boolean).length}
        menuRef={menu}
        onOpen={() => setChoosingMove(false)}
      >
        {choosingMove ? (
          <>
            <button
              type="button"
              onClick={() => slideMenu(menu.current!, 'parent', () => setChoosingMove(false))}
            >
              <StrokeIcon path="m15 18-6-6 6-6" />
              移動
            </button>
            {moves.map(({ destination, label, icon }) => (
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
            ))}
          </>
        ) : (
          <>
            <button type="button" onClick={() => open(rename.current)}>
              <StrokeIcon path="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
              名前を変更
            </button>
            <button
              type="button"
              onClick={async (event) => {
                await copyAgentId(agentId, event.currentTarget as HTMLButtonElement)
                menu.current?.hidePopover()
              }}
            >
              <StrokeIcon path="M15 5V4Q15 3 14 3H4Q3 3 3 4V14Q3 15 4 15H5M8 10Q8 8 10 8H19Q21 8 21 10V19Q21 21 19 21H10Q8 21 8 19Z" />
              エージェント ID をコピー
            </button>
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
              <button
                type="button"
                onClick={() => slideMenu(menu.current!, 'submenu', () => setChoosingMove(true))}
              >
                <StrokeIcon path="M7 20V4M3 8l4-4 4 4M17 4v16m-4-4 4 4 4-4" />
                移動
                <span class="submenu-mark">
                  <StrokeIcon path="m9 18 6-6-6-6" size={16} />
                </span>
              </button>
            )}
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
              <StrokeIcon path="M21 12a9 9 0 1 1-9-9c2.5 0 4.9 1 6.7 2.7L21 8M21 3v5h-5" />
              再起動
            </button>
            <button
              type="button"
              class="danger"
              onClick={() => {
                branchRequest.current++
                setDeleting(false)
                setBranchInfo(null)
                setDeleteBranch(false)
                setLoadingBranch(false)
                open(close.current)
              }}
            >
              <StrokeIcon path="M12 2v10M18.36 6.64a9 9 0 1 1-12.73 0" />
              エージェントを終了
            </button>
            {linked && (
              <button
                type="button"
                class="danger"
                onClick={() => {
                  const sequence = ++branchRequest.current
                  setDeleting(true)
                  setBranchInfo(null)
                  setDeleteBranch(false)
                  setLoadingBranch(true)
                  open(close.current)
                  void loadAgentWorktreeBranch(agentId).then((info) => {
                    if (branchRequest.current !== sequence) return
                    setBranchInfo(info)
                    setDeleteBranch(!!info?.branch && info.merged)
                    setLoadingBranch(false)
                  })
                }}
              >
                <StrokeIcon path="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6" />
                ワークツリーを削除
              </button>
            )}
          </>
        )}
      </OptionsMenu>
      <dialog class="agent-dialog" ref={rename}>
        <form
          onSubmit={async (event) => {
            event.preventDefault()
            if (!input.current || saving) return
            const value = input.current.value.trim()
            if (!value) return setError('名前を入力してください')
            setSaving(true)
            const message = await renameAgent(projectId, agentId, value)
            setSaving(false)
            setError(message)
            if (!message) rename.current?.close()
          }}
        >
          <strong>エージェント名を変更</strong>
          <div class="dialog-body">
            <input ref={input} maxLength={64} required disabled={saving} />
          </div>
          {error && <small role="alert">{error}</small>}
          <footer>
            <button type="button" disabled={saving} onClick={() => rename.current?.close()}>
              キャンセル
            </button>
            <button disabled={saving}>{saving && <Spinner />}保存</button>
          </footer>
        </form>
      </dialog>
      <dialog
        class="agent-dialog"
        ref={close}
        onClose={() => {
          branchRequest.current++
        }}
        onCancel={(event: Event) => {
          if (saving) event.preventDefault()
        }}
      >
        <form
          onSubmit={async (event) => {
            event.preventDefault()
            if (saving || (deleting && loadingBranch)) return
            setSaving(true)
            const removingBranch =
              deleting && deleteBranch && branchInfo?.branch ? branchInfo.branch : undefined
            const result = await closeAgent(
              projectId,
              agentId,
              () => {
                close.current?.close()
                return dissolveAgent(agentId)
              },
              warning || (busy ? 'working' : ''),
              deleting ? worktreeId : undefined,
              removingBranch,
              removingBranch ? !branchInfo?.merged : undefined,
            )
            setSaving(false)
            setWarning(result.warning ?? '')
            setError(result.error)
          }}
        >
          <strong>{deleting ? 'ワークツリーを削除' : 'エージェントを終了'}</strong>
          <div class="dialog-body">
            {deleting ? (
              <>
                <span>「{name}」を終了して、次のワークツリーを削除しますか？</span>
                <code>{worktreeId}</code>
                {loadingBranch ? (
                  <small>
                    <Spinner />
                  </small>
                ) : (
                  branchInfo?.branch && (
                    <div class="close-branch">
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
                  )
                )}
                <small>Git 管理外のファイルも削除されます</small>
              </>
            ) : (
              <>
                <span>「{name}」を終了しますか？</span>
                <small>端末を終了し、一覧から削除します</small>
              </>
            )}
            {warning === 'blocked' ? (
              <span role="alert">入力待ちです。回答せずに終了しますか？</span>
            ) : (
              (busy || warning === 'working') && (
                <span role="alert">実行中の作業が中断されます</span>
              )
            )}
          </div>
          {error && <small role="alert">{error}</small>}
          <footer>
            <button type="button" disabled={saving} onClick={() => close.current?.close()}>
              キャンセル
            </button>
            <button class="danger" disabled={saving || (deleting && loadingBranch)}>
              {saving && <Spinner />}
              {deleting ? '削除' : '終了'}
            </button>
          </footer>
        </form>
      </dialog>
    </span>
  )
}
