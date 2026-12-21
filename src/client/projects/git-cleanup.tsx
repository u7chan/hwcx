import { useEffect, useRef } from 'hono/jsx'
import {
  isRemovableCleanupBranch,
  isRemovableCleanupWorktree,
  type CleanupBranch,
  type CleanupWorktree,
} from '../../shared/project'
import { DialogFrame, showDialog } from '../dialog'
import { ModeSwitch } from '../mode-switch'
import { BranchIcon, BranchName } from './branch'
import { formatUpdatedDate } from './clock'
import {
  closeGitCleanup,
  deleteSelectedCleanupItems,
  gitCleanupState,
  reloadGitCleanup,
  selectCleanupBranches,
  selectCleanupWorktrees,
  setCleanupConfirming,
  setCleanupTab,
  toggleCleanupBranch,
  toggleCleanupWorktree,
  type CleanupTab,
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

function worktreeStatus(tree: CleanupWorktree) {
  if (tree.isMain) return { label: 'メイン', tone: 'neutral' }
  if (tree.inUse) return { label: '使用中', tone: 'active' }
  if (tree.locked) return { label: 'ロック中', tone: 'warning' }
  if (!tree.available) return { label: 'フォルダーなし', tone: 'warning' }
  if (tree.dirty) return { label: '未コミットあり', tone: 'dirty' }
  return { label: '未使用', tone: 'clean' }
}

export function branchMergeStatus(branch: { merged: boolean; noCommits: boolean }) {
  if (branch.noCommits) return { label: 'コミットなし', tone: 'neutral' }
  if (branch.merged) return { label: 'マージ済み', tone: 'merged' }
  return { label: '未マージ', tone: 'unmerged' }
}

function branchStatus(branch: CleanupBranch) {
  if (branch.isDefault) return { label: 'デフォルト', tone: 'neutral' }
  if (branch.checkedOut) return { label: 'チェックアウト中', tone: 'active' }
  return branchMergeStatus(branch)
}

export function GitCleanupDialog() {
  const dialog = useRef<HTMLDialogElement>(null)
  const state = gitCleanupState.value
  const projectId = state?.projectId

  useEffect(() => {
    if (projectId && dialog.current && !dialog.current.open) showDialog(dialog.current)
  }, [projectId])

  const info = state?.info
  const tab: CleanupTab = state?.tab ?? 'worktrees'
  const confirming = !!state?.confirming
  const deleting = !!state?.deleting

  const removableWorktrees = info?.worktrees.filter(isRemovableCleanupWorktree) ?? []
  const removableBranches = info?.branches.filter(isRemovableCleanupBranch) ?? []
  const mergedRemovableBranches = removableBranches.filter((branch) => branch.merged)

  const selectedWorktreeItems =
    info?.worktrees.filter((tree) => state?.selectedWorktrees.has(tree.path)) ?? []
  const selectedBranchItems =
    info?.branches.filter((branch) => state?.selectedBranches.has(branch.name)) ?? []
  const selectedCount =
    tab === 'worktrees' ? selectedWorktreeItems.length : selectedBranchItems.length
  const selectedUnmergedCount = selectedBranchItems.filter((branch) => !branch.merged).length

  const allWorktreesSelected =
    removableWorktrees.length > 0 &&
    removableWorktrees.every((tree) => state?.selectedWorktrees.has(tree.path))
  const allBranchesSelected =
    removableBranches.length > 0 &&
    removableBranches.every((branch) => state?.selectedBranches.has(branch.name))
  const mergedBranchesSelected =
    mergedRemovableBranches.length > 0 &&
    selectedBranchItems.length === mergedRemovableBranches.length &&
    mergedRemovableBranches.every((branch) => state?.selectedBranches.has(branch.name))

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
          <small>ワークツリーとブランチ</small>
        </strong>
        <div class="dialog-body">
          <ModeSwitch
            value={tab}
            disabled={deleting}
            options={[
              ['worktrees', info ? `ワークツリー ${info.worktrees.length}` : 'ワークツリー'],
              ['branches', info ? `ブランチ ${info.branches.length}` : 'ブランチ'],
            ]}
            onChange={setCleanupTab}
          />
          {state?.summary && (
            <div
              class="cleanup-banner"
              data-tone={state.summary.failures.length ? 'error' : 'ok'}
              role={state.summary.failures.length ? 'alert' : 'status'}
            >
              <span>
                {state.summary.failures.length === 0
                  ? `${state.summary.deleted}件の${state.summary.kind === 'worktrees' ? 'ワークツリー' : 'ブランチ'}を削除しました`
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
          {state?.status === 'ready' && info && tab === 'worktrees' && (
            <>
              <div class="cleanup-toolbar">
                <button
                  type="button"
                  disabled={removableWorktrees.length === 0}
                  onClick={() =>
                    selectCleanupWorktrees(
                      allWorktreesSelected ? [] : removableWorktrees.map((tree) => tree.path),
                    )
                  }
                >
                  {allWorktreesSelected
                    ? '選択を解除'
                    : `削除可能を選択 (${removableWorktrees.length})`}
                </button>
                <small>
                  {selectedWorktreeItems.length > 0
                    ? `${selectedWorktreeItems.length}件選択中`
                    : `削除可能 ${removableWorktrees.length}件`}
                </small>
              </div>
              <div class="cleanup-list">
                {info.worktrees.length === 0 ? (
                  <small class="cleanup-empty">ワークツリーはありません</small>
                ) : (
                  info.worktrees.map((tree) => {
                    const removable = isRemovableCleanupWorktree(tree)
                    const selected = state.selectedWorktrees.has(tree.path)
                    const status = worktreeStatus(tree)
                    return (
                      <button
                        key={tree.path}
                        type="button"
                        class="cleanup-item"
                        disabled={!removable}
                        aria-pressed={removable ? (selected ? 'true' : 'false') : undefined}
                        onClick={() => toggleCleanupWorktree(tree.path)}
                      >
                        <span
                          class="cleanup-check"
                          data-checked={String(selected)}
                          data-disabled={String(!removable)}
                        >
                          {selected && (
                            <StrokeIcon path={checkIconPath} size={14} strokeWidth={2.4} />
                          )}
                        </span>
                        <span class="cleanup-item-body">
                          <span class="cleanup-item-main">
                            <BranchIcon worktreeId={tree.id} />
                            <BranchName branch={tree.branch} />
                          </span>
                          <span class="cleanup-item-meta">
                            <span class="cleanup-folder">
                              <FolderIcon />
                              <code>{folderName(tree.path)}</code>
                            </span>
                            <span class="cleanup-date">{formatUpdatedDate(tree.updatedAt)}</span>
                            <span class="cleanup-badge" data-tone={status.tone}>
                              {status.label}
                            </span>
                          </span>
                        </span>
                      </button>
                    )
                  })
                )}
              </div>
            </>
          )}
          {state?.status === 'ready' && info && tab === 'branches' && (
            <>
              <div class="cleanup-toolbar">
                {mergedRemovableBranches.length === removableBranches.length ? (
                  <button
                    type="button"
                    disabled={removableBranches.length === 0}
                    onClick={() =>
                      selectCleanupBranches(
                        allBranchesSelected ? [] : removableBranches.map((branch) => branch.name),
                      )
                    }
                  >
                    {allBranchesSelected
                      ? '選択を解除'
                      : `マージ済みを選択 (${mergedRemovableBranches.length})`}
                  </button>
                ) : (
                  <>
                    {mergedRemovableBranches.length > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          selectCleanupBranches(
                            mergedBranchesSelected
                              ? []
                              : mergedRemovableBranches.map((branch) => branch.name),
                          )
                        }
                      >
                        {mergedBranchesSelected
                          ? '選択を解除'
                          : `マージ済み (${mergedRemovableBranches.length})`}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={removableBranches.length === 0}
                      onClick={() =>
                        selectCleanupBranches(
                          allBranchesSelected ? [] : removableBranches.map((branch) => branch.name),
                        )
                      }
                    >
                      {allBranchesSelected ? '選択を解除' : 'すべて選択'}
                    </button>
                  </>
                )}
                <small>
                  {selectedBranchItems.length > 0
                    ? `${selectedBranchItems.length}件選択中`
                    : `削除可能 ${removableBranches.length}件`}
                </small>
              </div>
              <div class="cleanup-list">
                {info.branches.length === 0 ? (
                  <small class="cleanup-empty">ブランチはありません</small>
                ) : (
                  info.branches.map((branch) => {
                    const removable = isRemovableCleanupBranch(branch)
                    const selected = state.selectedBranches.has(branch.name)
                    const status = branchStatus(branch)
                    return (
                      <button
                        key={branch.name}
                        type="button"
                        class="cleanup-item"
                        disabled={!removable}
                        aria-pressed={removable ? (selected ? 'true' : 'false') : undefined}
                        onClick={() => toggleCleanupBranch(branch.name)}
                      >
                        <span
                          class="cleanup-check"
                          data-checked={String(selected)}
                          data-disabled={String(!removable)}
                        >
                          {selected && (
                            <StrokeIcon path={checkIconPath} size={14} strokeWidth={2.4} />
                          )}
                        </span>
                        <span class="cleanup-item-body">
                          <span class="cleanup-item-main">
                            <BranchIcon worktreeId="main" />
                            <BranchName branch={branch.name} />
                          </span>
                          <span class="cleanup-item-meta">
                            <span class="cleanup-date">{formatUpdatedDate(branch.updatedAt)}</span>
                            <span class="cleanup-badge" data-tone={status.tone}>
                              {status.label}
                            </span>
                          </span>
                        </span>
                      </button>
                    )
                  })
                )}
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
            disabled={selectedCount === 0 || state?.status !== 'ready'}
            onClick={() => slideMenu(dialog.current!, 'submenu', () => setCleanupConfirming(true))}
          >
            {selectedCount > 0 ? `${selectedCount}件を削除` : '削除'}
          </button>
        </footer>
      </form>
      {confirming && info && (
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
            <span>
              {tab === 'worktrees'
                ? `次の${selectedWorktreeItems.length}件のワークツリーを削除しますか？`
                : `次の${selectedBranchItems.length}件のブランチを削除しますか？`}
            </span>
            {tab === 'worktrees' && (
              <small class="cleanup-confirm-note">
                ブランチと会話履歴は残ります。Git
                の管理対象から除外したファイルもフォルダーごと削除されます
              </small>
            )}
            {tab === 'branches' && selectedUnmergedCount > 0 && (
              <div class="cleanup-warning" role="alert">
                <StrokeIcon path={warningIconPath} size={18} />
                <span>
                  未マージのブランチが{selectedUnmergedCount}
                  件含まれます。削除するとマージされていないコミットを復元できなくなります
                </span>
              </div>
            )}
            <ul class="cleanup-confirm-list">
              {tab === 'worktrees'
                ? selectedWorktreeItems.map((tree) => (
                    <li key={tree.path}>
                      <span class="cleanup-confirm-name">
                        <code>{tree.branch}</code>
                        <small>{folderName(tree.path)}</small>
                      </span>
                      {!tree.available && (
                        <span class="cleanup-badge" data-tone="warning">
                          フォルダーなし
                        </span>
                      )}
                    </li>
                  ))
                : selectedBranchItems.map((branch) => (
                    <li key={branch.name}>
                      <span class="cleanup-confirm-name">
                        <code>{branch.name}</code>
                      </span>
                      <span class="cleanup-badge" data-tone={branchMergeStatus(branch).tone}>
                        {branchMergeStatus(branch).label}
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
