import { useState } from 'hono/jsx'
import { publicAgentId } from '../../shared/messaging'
import { DialogFrame, showDialog } from '../dialog'
import { CopyButton } from './copy-button'
import { renameAgent, worktreePath } from './projects-store'
import { Spinner } from './status-icon'
import './agent-info.css'

export function showAgentInfoDialog(dialog: HTMLDialogElement | null, name: string) {
  const input = dialog?.querySelector('input')
  if (input) input.value = name
  showDialog(dialog)
}

export function AgentInfoDialog({
  dialogRef,
  projectId,
  agentId,
  worktreeId,
}: {
  dialogRef: { current: HTMLDialogElement | null }
  projectId: string
  agentId: string
  worktreeId: string
}) {
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const id = publicAgentId(agentId)
  const path = worktreePath({ projectId, worktreeId })
  return (
    <DialogFrame dialogRef={dialogRef} className="agent-info" onClose={() => setError('')}>
      <form
        onSubmit={async (event) => {
          event.preventDefault()
          const input = dialogRef.current?.querySelector('input')
          if (!input || saving) return
          const name = input.value.trim()
          if (!name) return setError('名前を入力してください')
          setSaving(true)
          const message = await renameAgent(projectId, agentId, name)
          setSaving(false)
          setError(message)
          if (!message) dialogRef.current?.close()
        }}
      >
        <strong>エージェント情報</strong>
        <div class="dialog-body">
          <label>
            エージェント名
            <input maxLength={64} required disabled={saving} />
          </label>
          <div class="agent-id">
            <span>エージェント ID</span>
            <code>{id}</code>
            <CopyButton text={id} />
          </div>
          {path && (
            <div class="agent-folder">
              <span>作業フォルダー</span>
              <code>{path}</code>
              <CopyButton text={path} />
            </div>
          )}
        </div>
        {error && <small role="alert">{error}</small>}
        <footer>
          <button type="button" disabled={saving} onClick={() => dialogRef.current?.close()}>
            キャンセル
          </button>
          <button disabled={saving}>{saving && <Spinner />}保存</button>
        </footer>
      </form>
    </DialogFrame>
  )
}
