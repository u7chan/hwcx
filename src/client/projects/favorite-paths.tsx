import { useEffect, useRef } from 'hono/jsx'
import { DialogFrame, showDialog } from '../dialog'
import {
  closeFavoritePaths,
  favoritePathsDialog,
  favoritePathsOf,
  loadFavoritePaths,
  removeSelectedFavoritePaths,
  selectFavoritePaths,
} from './favorite-paths-store'
import { isOutOfReach } from './file-tree-store'
import { getSelectedAgent } from './projects-store'
import { ReferenceIcon, referenceName } from './reference-chip'
import { addDraftReference } from './references-store'
import { Spinner } from './status-icon'
import { StrokeIcon, checkIconPath, warningIconPath } from './stroke-icon'
import './git-cleanup.css'
import './favorite-paths.css'

export function FavoritePathButtons() {
  const agent = getSelectedAgent()
  const paths = favoritePathsOf(agent?.projectId)
    .filter((item) => agent && item.worktreeIds.includes(agent.worktreeId))
    .map((item) => item.path)
    .filter((path) => !agent?.favoritePathsOutOfReach?.includes(path) && !isOutOfReach(path))
  if (!paths.length) return null
  return (
    <div class="favorite-buttons">
      {paths.map((path) => (
        <button key={path} type="button" class="file-chip" onClick={() => addDraftReference(path)}>
          <ReferenceIcon path={path} />
          <span>{referenceName(path, paths)}</span>
        </button>
      ))}
    </div>
  )
}

export function FavoritePathsDialog() {
  const dialog = useRef<HTMLDialogElement>(null)
  const state = favoritePathsDialog.value
  const projectId = state?.projectId

  useEffect(() => {
    if (projectId && dialog.current && !dialog.current.open) showDialog(dialog.current)
  }, [projectId])

  const items = favoritePathsOf(projectId).toSorted(
    (a, b) => Number(a.worktreeIds.length > 0) - Number(b.worktreeIds.length > 0),
  )
  const paths = items.map((item) => item.path)
  const missing = items.filter((item) => !item.worktreeIds.length).map((item) => item.path)
  const selected = state?.selected ?? new Set<string>()
  const suggested = missing.length ? missing : paths
  const onlySuggestedSelected =
    selected.size === suggested.length && suggested.every((path) => selected.has(path))
  const removing = !!state?.removing

  return (
    <DialogFrame
      dialogRef={dialog}
      className="git-cleanup"
      closesOnOutsideTap={!removing}
      preventCancel={removing}
      onClose={closeFavoritePaths}
    >
      <form method="dialog">
        <strong>
          <span>{state?.projectName ?? ''}</span>
          <small>お気に入りのパス</small>
        </strong>
        <div class="dialog-body">
          {state?.status === 'loading' && (
            <div class="cleanup-state" role="status">
              <Spinner />
            </div>
          )}
          {state?.status === 'error' && (
            <div class="cleanup-state">
              <small role="alert">お気に入りのパスを取得できませんでした</small>
              <button
                type="button"
                class="cleanup-retry"
                onClick={() => void loadFavoritePaths(state.projectId)}
              >
                再読み込み
              </button>
            </div>
          )}
          {state?.status === 'ready' && !items.length && (
            <div class="cleanup-state">
              <span>登録したパスはありません</span>
              <small>ファイル一覧の各行にある「⋯」から追加できます</small>
            </div>
          )}
          {state?.status === 'ready' && items.length > 0 && (
            <>
              <div class="cleanup-toolbar">
                <button
                  type="button"
                  disabled={removing}
                  onClick={() => selectFavoritePaths(onlySuggestedSelected ? [] : suggested)}
                >
                  {onlySuggestedSelected
                    ? '選択を解除'
                    : missing.length
                      ? `見つからないパスを選択 (${missing.length})`
                      : 'すべて選択'}
                </button>
                <small>
                  {selected.size ? `${selected.size}件選択中` : `登録 ${items.length}件`}
                </small>
              </div>
              <div class="cleanup-list">
                {items.map(({ path, worktreeIds }) => {
                  const checked = selected.has(path)
                  return (
                    <button
                      key={path}
                      type="button"
                      class="cleanup-item"
                      disabled={removing}
                      aria-pressed={checked ? 'true' : 'false'}
                      onClick={() =>
                        selectFavoritePaths(
                          checked
                            ? [...selected].filter((item) => item !== path)
                            : [...selected, path],
                        )
                      }
                    >
                      <span class="cleanup-check" data-checked={String(checked)}>
                        {checked && <StrokeIcon path={checkIconPath} size={14} strokeWidth={2.4} />}
                      </span>
                      <span class="cleanup-item-body">
                        <span class="favorite-path-name">
                          <ReferenceIcon path={path} />
                          <span>{referenceName(path, paths)}</span>
                          {!worktreeIds.length && (
                            <span class="cleanup-badge favorite-path-missing" data-tone="warning">
                              <StrokeIcon path={warningIconPath} size={13} strokeWidth={2} />
                              見つかりません
                            </span>
                          )}
                        </span>
                        <code class="favorite-path-full">{path}</code>
                      </span>
                    </button>
                  )
                })}
              </div>
            </>
          )}
        </div>
        {state?.error && <small role="alert">{state.error}</small>}
        <footer>
          <button type="button" disabled={removing} onClick={() => dialog.current?.close()}>
            閉じる
          </button>
          <button
            type="button"
            class="danger"
            disabled={!selected.size || removing || state?.status !== 'ready'}
            onClick={() => void removeSelectedFavoritePaths()}
          >
            {removing && <Spinner />}
            {selected.size ? `${selected.size}件を外す` : '外す'}
          </button>
        </footer>
      </form>
    </DialogFrame>
  )
}
