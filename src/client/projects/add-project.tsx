import { useRef, useState } from 'hono/jsx'
import { PlusIcon } from './plus-icon'
import { registerProject } from './projects-store'

export function AddProject() {
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  return (
    <>
      <button
        type="button"
        class="add-project"
        aria-label="プロジェクトを追加"
        onClick={() => {
          setError('')
          if (input.current) input.current.value = ''
          dialog.current?.showModal()
        }}
      >
        <PlusIcon />
      </button>
      <dialog
        ref={dialog}
        class="agent-dialog create-agent"
        aria-label="プロジェクトを追加"
        onCancel={(event: Event) => {
          if (saving) event.preventDefault()
        }}
      >
        <form
          onSubmit={async (event) => {
            event.preventDefault()
            if (saving || !input.current) return
            setSaving(true)
            const message = await registerProject(input.current.value)
            setSaving(false)
            setError(message)
            if (!message) dialog.current?.close()
          }}
        >
          <strong>プロジェクトを追加</strong>
          <label>
            サーバー上の Git リポジトリの絶対パス
            <input
              ref={input}
              required
              disabled={saving}
              placeholder="/home/user/workspace/my-app"
              autoCapitalize="none"
              spellcheck={false}
            />
          </label>
          {error && <small role="alert">{error}</small>}
          <footer>
            <button type="button" disabled={saving} onClick={() => dialog.current?.close()}>
              キャンセル
            </button>
            <button disabled={saving}>{saving ? '登録中…' : '登録'}</button>
          </footer>
        </form>
      </dialog>
    </>
  )
}
