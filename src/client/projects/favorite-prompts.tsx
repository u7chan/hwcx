import { useEffect, useRef } from 'hono/jsx'
import {
  maxFavoritePromptNameLength,
  maxFavoritePromptTextLength,
} from '../../shared/favorite-prompt'
import { DialogFrame, showDialog } from '../dialog'
import {
  closeFavoritePrompts,
  editFavoritePrompt,
  favoritePromptsDialog,
  favoritePromptsOf,
  hasUnsavedFavoritePrompt,
  openFavoritePrompt,
  removeFavoritePrompt,
  requestPrompt,
  saveFavoritePrompt,
  showFavoritePromptsView,
} from './favorite-prompts-store'
import { getSelectedAgent } from './projects-store'
import { slideMenu } from './slide-menu'
import { Spinner } from './status-icon'
import { StrokeIcon, promptIconPath, trashIconPath } from './stroke-icon'
import './git-cleanup.css'
import './favorite-paths.css'
import './favorite-prompts.css'

export function FavoritePromptButtons() {
  const prompts = favoritePromptsOf(getSelectedAgent()?.projectId)
  if (!prompts.length) return null
  return (
    <div class="favorite-buttons">
      {prompts.map(({ id, name, text }) => (
        <button key={id} type="button" class="file-chip" onClick={() => requestPrompt(text)}>
          <StrokeIcon path={promptIconPath} size={18} />
          <span>{name}</span>
        </button>
      ))}
    </div>
  )
}

export function FavoritePromptsDialog() {
  const dialog = useRef<HTMLDialogElement>(null)
  const state = favoritePromptsDialog.value
  const projectId = state?.projectId

  useEffect(() => {
    if (projectId && dialog.current && !dialog.current.open) showDialog(dialog.current)
  }, [projectId])

  const prompts = favoritePromptsOf(projectId)
  const view = state?.view ?? 'list'
  const saving = !!state?.saving
  const draft = state?.draft
  const unsaved = hasUnsavedFavoritePrompt.value
  const slideForward = (show: () => void) => slideMenu(dialog.current!, 'submenu', show)
  const slideBack = (to: 'list' | 'edit') =>
    slideMenu(dialog.current!, 'parent', () => showFavoritePromptsView(to))
  const returnToListAfter = async (change: Promise<boolean>) => {
    if ((await change) && dialog.current?.open) slideBack('list')
  }

  return (
    <DialogFrame
      dialogRef={dialog}
      className="git-cleanup favorite-prompts-dialog"
      closesOnOutsideTap={view === 'list'}
      preventCancel={saving || unsaved}
      onClose={closeFavoritePrompts}
    >
      <form method="dialog" data-covered={String(view !== 'list')}>
        <strong>
          <span>{state?.projectName ?? ''}</span>
          <small>お気に入りのプロンプト</small>
        </strong>
        <div class="dialog-body">
          {prompts.length ? (
            <div class="cleanup-list">
              {prompts.map((prompt) => (
                <button
                  key={prompt.id}
                  type="button"
                  class="cleanup-item"
                  onClick={() => slideForward(() => openFavoritePrompt(prompt))}
                >
                  <span class="prompt-summary">
                    <span>{prompt.name}</span>
                    <small>{prompt.text}</small>
                  </span>
                  <StrokeIcon path="m9 18 6-6-6-6" size={16} />
                </button>
              ))}
            </div>
          ) : (
            <div class="cleanup-state">
              <span>登録したプロンプトはありません</span>
              <small>追加すると、新しい会話の画面にボタンが並びます</small>
            </div>
          )}
        </div>
        <footer>
          <button type="button" onClick={() => dialog.current?.close()}>
            閉じる
          </button>
          <button type="button" onClick={() => slideForward(() => openFavoritePrompt())}>
            追加
          </button>
        </footer>
      </form>
      {state && draft && view === 'edit' && (
        <form
          key="edit"
          class="dialog-subpage"
          onSubmit={(event) => {
            event.preventDefault()
            void returnToListAfter(saveFavoritePrompt())
          }}
        >
          <strong>
            <button
              type="button"
              class="dialog-back"
              disabled={saving}
              onClick={() => slideBack('list')}
            >
              <StrokeIcon path="m15 18-6-6 6-6" />
              {state.opened.id ? 'プロンプトを編集' : 'プロンプトを追加'}
            </button>
          </strong>
          <div class="dialog-body prompt-editor">
            <label>
              名前
              <input
                value={draft.name}
                disabled={saving}
                maxLength={maxFavoritePromptNameLength}
                autoComplete="off"
                placeholder="例: 週次の依存更新"
                onInput={(event) =>
                  editFavoritePrompt({ name: (event.target as HTMLInputElement).value })
                }
              />
            </label>
            <label>
              本文
              <textarea
                value={draft.text}
                disabled={saving}
                maxLength={maxFavoritePromptTextLength}
                placeholder="例: 依存パッケージを更新し、テストを通して PR を作ってください"
                onInput={(event) =>
                  editFavoritePrompt({ text: (event.target as HTMLTextAreaElement).value })
                }
              />
            </label>
            {state.opened.id && (
              <button
                type="button"
                class="prompt-remove"
                disabled={saving}
                onClick={() => slideForward(() => showFavoritePromptsView('remove'))}
              >
                <StrokeIcon path={trashIconPath} size={18} />
                プロンプトを削除
              </button>
            )}
          </div>
          {state.error && <small role="alert">{state.error}</small>}
          <footer>
            <button type="button" disabled={saving} onClick={() => slideBack('list')}>
              キャンセル
            </button>
            <button disabled={saving || !unsaved || !draft.name.trim() || !draft.text.trim()}>
              {saving && <Spinner />}
              保存
            </button>
          </footer>
        </form>
      )}
      {state && view === 'remove' && (
        <form
          key="remove"
          class="dialog-subpage"
          onSubmit={(event) => {
            event.preventDefault()
            void returnToListAfter(removeFavoritePrompt())
          }}
        >
          <strong>
            <button
              type="button"
              class="dialog-back"
              disabled={saving}
              onClick={() => slideBack('edit')}
            >
              <StrokeIcon path="m15 18-6-6 6-6" />
              削除の確認
            </button>
          </strong>
          <div class="dialog-body">
            <span>「{state.opened.name}」を削除しますか？</span>
            <small class="cleanup-confirm-note">本文は元に戻せません</small>
          </div>
          {state.error && <small role="alert">{state.error}</small>}
          <footer>
            <button type="button" disabled={saving} onClick={() => slideBack('edit')}>
              戻る
            </button>
            <button class="danger" disabled={saving}>
              {saving && <Spinner />}
              削除する
            </button>
          </footer>
        </form>
      )}
    </DialogFrame>
  )
}
