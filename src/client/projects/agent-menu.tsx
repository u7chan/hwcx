import { useId, useRef, useState } from 'hono/jsx'
import { closeAgent, renameAgent } from './projects-store'

export function AgentMenu({
  projectId,
  agentId,
  worktreeId,
  name,
  busy,
}: {
  projectId: string
  agentId: string
  worktreeId: string
  name: string
  busy: boolean
}) {
  const id = useId()
  const [error, setError] = useState('')
  const [deleting, setDeleting] = useState(false)
  const linked = worktreeId !== 'main'
  const [warning, setWarning] = useState('')
  const [saving, setSaving] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const rename = useRef<HTMLDialogElement>(null)
  const close = useRef<HTMLDialogElement>(null)

  function open(dialog: HTMLDialogElement | null) {
    menu.current?.hidePopover()
    setWarning('')
    setError('')
    if (input.current) input.current.value = name
    dialog?.showModal()
  }

  return (
    <>
      <button
        type="button"
        class="agent-options"
        aria-label={name + ' の操作'}
        popovertarget={id}
        onClick={(event) => {
          const rect = (event.currentTarget as HTMLButtonElement).getBoundingClientRect()
          if (menu.current) {
            const above =
              innerHeight - rect.bottom < (linked ? 156 : 112) &&
              rect.top > innerHeight - rect.bottom
            menu.current.style.top = above ? 'auto' : rect.bottom + 'px'
            menu.current.style.bottom = above ? innerHeight - rect.top + 'px' : 'auto'
            menu.current.style.right = Math.min(innerWidth - rect.right, innerWidth - 200) + 'px'
          }
        }}
      >
        ⋯
      </button>
      <div id={id} class="agent-menu" popover="auto" ref={menu}>
        <button type="button" onClick={() => open(rename.current)}>
          名前を変更
        </button>
        <button
          type="button"
          onClick={() => {
            setDeleting(false)
            open(close.current)
          }}
        >
          閉じる
        </button>
        {linked && (
          <button
            type="button"
            class="danger"
            onClick={() => {
              setDeleting(true)
              open(close.current)
            }}
          >
            ワークツリーを削除
          </button>
        )}
      </div>
      <dialog class="agent-dialog" ref={rename} aria-labelledby={id + '-rename'}>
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
          <strong id={id + '-rename'}>エージェント名を変更</strong>
          <input
            aria-label="エージェント名"
            ref={input}
            maxLength={64}
            required
            disabled={saving}
          />
          {error && <small role="alert">{error}</small>}
          <footer>
            <button type="button" disabled={saving} onClick={() => rename.current?.close()}>
              キャンセル
            </button>
            <button disabled={saving}>{saving ? '保存中…' : '保存'}</button>
          </footer>
        </form>
      </dialog>
      <dialog
        class="agent-dialog"
        ref={close}
        aria-labelledby={id + '-close'}
        onCancel={(event: Event) => {
          if (saving) event.preventDefault()
        }}
      >
        <form
          onSubmit={async (event) => {
            event.preventDefault()
            if (saving) return
            setSaving(true)
            const result = await closeAgent(
              projectId,
              agentId,
              warning || (busy ? 'working' : ''),
              deleting ? worktreeId : undefined,
            )
            setSaving(false)
            setWarning(result.warning ?? '')
            setError(result.error)
          }}
        >
          <strong id={id + '-close'}>
            {deleting ? 'ワークツリーを削除' : 'エージェントを閉じる'}
          </strong>
          {deleting ? (
            <>
              <span>「{name}」を閉じて、次のワークツリーを削除しますか？</span>
              <code>{worktreeId}</code>
              <small>
                ブランチと会話履歴は残ります。Git
                の管理対象から除外したファイルもフォルダーごと削除されます。
              </small>
            </>
          ) : (
            <>
              <span>「{name}」を閉じますか？</span>
              <small>端末を終了し、一覧から削除します。会話履歴は残ります。</small>
            </>
          )}
          {warning === 'blocked' ? (
            <span role="alert">確認待ちの操作があります。回答せずに終了しますか？</span>
          ) : (
            (busy || warning === 'working') && (
              <span role="alert">実行中の作業が中断されます。</span>
            )
          )}
          {error && <small role="alert">{error}</small>}
          <footer>
            <button type="button" disabled={saving} onClick={() => close.current?.close()}>
              キャンセル
            </button>
            <button class="danger" disabled={saving}>
              {deleting ? (saving ? '削除中…' : '削除') : saving ? '終了中…' : '閉じる'}
            </button>
          </footer>
        </form>
      </dialog>
    </>
  )
}
