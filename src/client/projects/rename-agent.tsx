import { useState } from 'hono/jsx'
import { publicAgentId } from '../../shared/messaging'
import { DialogFrame, showDialog } from '../dialog'
import { CopyButton } from './copy-button'
import { renameAgent } from './projects-store'
import { Spinner } from './status-icon'
import './rename-agent.css'

export const renameIconPath = 'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z'

export function showRenameAgentDialog(dialog: HTMLDialogElement | null, name: string) {
  const input = dialog?.querySelector('input')
  if (input) input.value = name
  showDialog(dialog)
}

export function RenameAgentDialog({
  dialogRef,
  projectId,
  agentId,
}: {
  dialogRef: { current: HTMLDialogElement | null }
  projectId: string
  agentId: string
}) {
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const id = publicAgentId(agentId)
  return (
    <DialogFrame dialogRef={dialogRef} className="rename-agent" onClose={() => setError('')}>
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
        <strong>エージェント名を変更</strong>
        <div class="dialog-body">
          <input maxLength={64} required disabled={saving} />
          <div class="agent-id">
            <span>エージェント ID</span>
            <code>{id}</code>
            <CopyButton text={id} />
          </div>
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
