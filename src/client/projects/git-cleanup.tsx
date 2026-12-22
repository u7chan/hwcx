import { useEffect, useRef } from 'hono/jsx'
import { detachedHead } from '../../shared/project'
import { DialogFrame, showDialog } from '../dialog'
import { BranchIcon, BranchName } from './branch'
import { formatUpdatedDate } from './clock'
import {
  closeGitCleanup,
  deleteSelectedCleanupItems,
  gitCleanupState,
  reloadGitCleanup,
  selectCleanupItems,
  setCleanupConfirming,
  toggleCleanupItem,
  type CleanupItem,
} from './git-cleanup-store'
import { slideMenu } from './slide-menu'
import { Spinner } from './status-icon'
import { StrokeIcon, warningIconPath } from './stroke-icon'
import './git-cleanup.css'

const checkIconPath = 'm4 12 5 5L20 6'

function FolderIcon() {
  return (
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
  )
}

function folderName(path: string) {
  return path.split('/').filter(Boolean).at(-1) ?? path
}

export function branchMergeStatus(branch: { merged: boolean; noCommits: boolean }) {
  if (branch.noCommits) return { label: 'コミットなし', tone: 'neutral' }
  if (branch.merged) return { label: 'マージ済み', tone: 'merged' }
  return { label: '未マージ', tone: 'unmerged' }
}

function itemName({ branch, worktree }: CleanupItem) {
  if (branch) return branch.name
  return worktree && worktree.branch !== detachedHead ? worktree.branch : 'ブランチなし'
}

function itemStatuses({ branch, worktree }: CleanupItem) {
  if (branch?.isDefault) return [{ label: 'デフォルト', tone: 'neutral' }]
  if (worktree?.isMain) return [{ label: 'メイン', tone: 'neutral' }]
  if (worktree?.inUse) return [{ label: '使用中', tone: 'active' }]
  if (worktree?.locked) return [{ label: 'ロック中', tone: 'warning' }]
  if (worktree?.available && worktree.dirty) return [{ label: '未コミットあり', tone: 'dirty' }]
  return [
    ...(worktree && !worktree.available ? [{ label: 'フォルダーなし', tone: 'warning' }] : []),
    branch ? branchMergeStatus(branch) : { label: '未使用', tone: 'clean' },
  ]
}

function ItemStatuses({ item }: { item: CleanupItem }) {
  return (
    <>
      {itemStatuses(item).map((status) => (
        <span key={status.label} class="cleanup-badge" data-tone={status.tone}>
          {status.label}
        </span>
      ))}
    </>
  )
}

function WorktreeFolder({ path }: { path: string }) {
  return (
    <span class="cleanup-folder">
      <FolderIcon />
      <code>{folderName(path)}</code>
    </span>
  )
}

export function GitCleanupDialog() {
  const dialog = useRef<HTMLDialogElement>(null)
  const state = gitCleanupState.value
  const projectId = state?.projectId

  useEffect(() => {
    if (projectId && dialog.current && !dialog.current.open) showDialog(dialog.current)
  }, [projectId])

  const items = state?.items
  const confirming = !!state?.confirming
  const deleting = !!state?.deleting

  const removableCount = items?.filter((item) => item.removable).length ?? 0
  const mergedKeys =
    items?.filter((item) => item.removable && item.branch?.merged).map((item) => item.key) ?? []
  const selectedItems = items?.filter((item) => state?.selectedKeys.has(item.key)) ?? []
  const selectedUnmergedCount = selectedItems.filter(
    ({ branch }) => branch && !branch.merged,
  ).length
  const onlyMergedSelected =
    mergedKeys.length > 0 &&
    selectedItems.length === mergedKeys.length &&
    selectedItems.every((item) => item.branch?.merged)

  return (
    <DialogFrame
      dialogRef={dialog}
      className="git-cleanup"
      closesOnOutsideTap={!confirming && !deleting}
      preventCancel={deleting}
      onClose={closeGitCleanup}
    >
      <form method="dialog" data-covered={String(confirming)}>
        <strong>
          <span>{state?.projectName ?? ''}</span>
          <small>ブランチを整理</small>
        </strong>
        <div class="dialog-body">
          {state?.summary && (
            <div
              class="cleanup-banner"
              data-tone={state.summary.failures.length ? 'error' : 'ok'}
              role={state.summary.failures.length ? 'alert' : 'status'}
            >
              <span>
                {state.summary.failures.length === 0
                  ? `${state.summary.deleted}件を削除しました`
                  : state.summary.deleted > 0
                    ? `${state.summary.deleted}件を削除しました（${state.summary.failures.length}件失敗）`
                    : `${state.summary.failures.length}件の削除に失敗しました`}
              </span>
              {state.summary.failures.length > 0 && (
                <ul>
                  {state.summary.failures.map((item) => (
                    <li key={`${item.kind}:${item.target}`}>
                      <code>{item.label}</code>
                      <span>{item.reason}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {state?.status === 'loading' && (
            <div class="cleanup-state" role="status">
              <Spinner />
            </div>
          )}
          {state?.status === 'error' && (
            <div class="cleanup-state">
              <small role="alert">{state.error}</small>
              <button type="button" class="cleanup-retry" onClick={reloadGitCleanup}>
                再読み込み
              </button>
            </div>
          )}
          {state?.status === 'ready' && items && (
            <>
              <div class="cleanup-toolbar">
                <button
                  type="button"
                  disabled={mergedKeys.length === 0}
                  onClick={() => selectCleanupItems(onlyMergedSelected ? [] : mergedKeys)}
                >
                  {onlyMergedSelected ? '選択を解除' : `マージ済みを選択 (${mergedKeys.length})`}
                </button>
                <small>
                  {selectedItems.length > 0
                    ? `${selectedItems.length}件選択中`
                    : `削除可能 ${removableCount}件`}
                </small>
              </div>
              <div class="cleanup-list">
                {items.map((item) => {
                  const selected = state.selectedKeys.has(item.key)
                  return (
                    <button
                      key={item.key}
                      type="button"
                      class="cleanup-item"
                      disabled={!item.removable}
                      aria-pressed={item.removable ? (selected ? 'true' : 'false') : undefined}
                      onClick={() => toggleCleanupItem(item.key)}
                    >
                      <span
                        class="cleanup-check"
                        data-checked={String(selected)}
                        data-disabled={String(!item.removable)}
                      >
                        {selected && (
                          <StrokeIcon path={checkIconPath} size={14} strokeWidth={2.4} />
                        )}
                      </span>
                      <span class="cleanup-item-body">
                        <span class="cleanup-item-main">
                          <BranchIcon worktreeId={item.worktree?.id ?? 'main'} />
                          <BranchName branch={itemName(item)} />
                        </span>
                        <span class="cleanup-item-meta">
                          {item.worktree && <WorktreeFolder path={item.worktree.path} />}
                          <span class="cleanup-date">{formatUpdatedDate(item.updatedAt)}</span>
                          <ItemStatuses item={item} />
                        </span>
                      </span>
                    </button>
                  )
                })}
              </div>
            </>
          )}
        </div>
        <footer>
          <button type="button" onClick={() => dialog.current?.close()}>
            閉じる
          </button>
          <button
            type="button"
            class="danger"
            disabled={selectedItems.length === 0 || state?.status !== 'ready'}
            onClick={() => slideMenu(dialog.current!, 'submenu', () => setCleanupConfirming(true))}
          >
            {selectedItems.length > 0 ? `${selectedItems.length}件を削除` : '削除'}
          </button>
        </footer>
      </form>
      {confirming && items && (
        <form
          class="dialog-subpage"
          onSubmit={async (event) => {
            event.preventDefault()
            if (deleting) return
            const ok = await deleteSelectedCleanupItems()
            if (ok && dialog.current?.open)
              slideMenu(dialog.current, 'parent', () => setCleanupConfirming(false))
          }}
        >
          <strong>
            <button
              type="button"
              class="dialog-back"
              disabled={deleting}
              onClick={() =>
                slideMenu(dialog.current!, 'parent', () => setCleanupConfirming(false))
              }
            >
              <StrokeIcon path="m15 18-6-6 6-6" />
              削除の確認
            </button>
          </strong>
          <div class="dialog-body">
            <span>次の{selectedItems.length}件を削除しますか？</span>
            {selectedItems.some((item) => item.worktree) && (
              <small class="cleanup-confirm-note">
                フォルダー名のあるものは、ワークツリーも一緒に削除されます。Git
                管理外のファイルも消えます
              </small>
            )}
            {selectedUnmergedCount > 0 && (
              <div class="cleanup-warning" role="alert">
                <StrokeIcon path={warningIconPath} size={18} />
                <span>
                  未マージのブランチが{selectedUnmergedCount}
                  件含まれます。削除するとマージされていないコミットを復元できなくなります
                </span>
              </div>
            )}
            <ul class="cleanup-confirm-list">
              {selectedItems.map((item) => (
                <li key={item.key}>
                  <span class="cleanup-confirm-name">
                    <code>{itemName(item)}</code>
                    {item.worktree && (
                      <small>
                        <WorktreeFolder path={item.worktree.path} />
                      </small>
                    )}
                  </span>
                  <span class="cleanup-confirm-statuses">
                    <ItemStatuses item={item} />
                  </span>
                </li>
              ))}
            </ul>
          </div>
          {state?.error && <small role="alert">{state.error}</small>}
          <footer>
            <button
              type="button"
              disabled={deleting}
              onClick={() =>
                slideMenu(dialog.current!, 'parent', () => setCleanupConfirming(false))
              }
            >
              戻る
            </button>
            <button class="danger" disabled={deleting}>
              {deleting && <Spinner />}
              削除する
            </button>
          </footer>
        </form>
      )}
    </DialogFrame>
  )
}
