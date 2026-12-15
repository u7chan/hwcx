import { Spinner } from './status-icon'
import { useRef, useState } from 'hono/jsx'
import { OptionsMenu } from './options-menu'
import { StrokeIcon } from './stroke-icon'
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
      <OptionsMenu triggerClass="agent-options" menuHeight={linked ? 156 : 112} menuRef={menu}>
        <button type="button" onClick={() => open(rename.current)}>
          <StrokeIcon path="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
          名前を変更
        </button>
        <button
          type="button"
          class="danger"
          onClick={() => {
            setDeleting(false)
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
              setDeleting(true)
              open(close.current)
            }}
          >
            <StrokeIcon path="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6" />
            ワークツリーを削除
          </button>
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
          <input ref={input} maxLength={64} required disabled={saving} />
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
          <strong>{deleting ? 'ワークツリーを削除' : 'エージェントを終了'}</strong>
          {deleting ? (
            <>
              <span>「{name}」を終了して、次のワークツリーを削除しますか？</span>
              <code>{worktreeId}</code>
              <small>
                ブランチと会話履歴は残ります。Git
                の管理対象から除外したファイルもフォルダーごと削除されます。
              </small>
            </>
          ) : (
            <>
              <span>「{name}」を終了しますか？</span>
              <small>端末を終了し、一覧から削除します。会話履歴は残ります。</small>
            </>
          )}
          {warning === 'blocked' ? (
            <span role="alert">入力待ちです。回答せずに終了しますか？</span>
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
              {saving && <Spinner />}
              {deleting ? '削除' : '終了'}
            </button>
          </footer>
        </form>
      </dialog>
    </>
  )
}
