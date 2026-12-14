import { PlusIcon } from './plus-icon'
import { StatusIcon } from './status-icon'
import { useRef, useState } from 'hono/jsx'
import type { Project, Provider } from '../../shared/project'
import { ProviderIcon } from './provider-icons'
import { changeAgentState, createAgent } from './projects-store'

const providers = { codex: 'Codex', claude: 'Claude Code', agy: 'Antigravity' }

export function AddAgent({ project }: { project: Project }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [provider, setProvider] = useState<Provider>('codex')
  const [name, setName] = useState(providers.codex)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const closed = project.agents.filter((a) => a.closedAt).sort((a, b) => b.closedAt! - a.closedAt!)
  const available = project.worktrees.find((t) => t.available)
  const tree = useRef<HTMLSelectElement>(null)
  return (
    <>
      <button
        type="button"
        class="add-agent"
        aria-label={project.name + ' にエージェントを追加'}
        onClick={() => {
          setProvider('codex')
          setName(providers.codex)
          setError('')
          if (tree.current) tree.current.value = available?.id ?? ''
          dialog.current?.showModal()
        }}
      >
        <PlusIcon />
      </button>
      <dialog
        class="agent-dialog create-agent"
        aria-label="エージェントを追加"
        ref={dialog}
        onCancel={(event: Event) => {
          if (saving) event.preventDefault()
        }}
      >
        <form
          onSubmit={async (event) => {
            event.preventDefault()
            if (saving || !tree.current || !available) return
            if (!name.trim()) return setError('名前を入力してください')
            setSaving(true)
            const message = await createAgent(project.id, {
              name: name.trim(),
              provider,
              worktreeId: tree.current.value,
            })
            setSaving(false)
            setError(message)
            if (!message) dialog.current?.close()
          }}
        >
          <strong>エージェントを追加</strong>
          <div>
            プロバイダー
            <div class="provider-options" role="group" aria-label="プロバイダー">
              {(Object.keys(providers) as Provider[]).map((id) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={provider === id ? 'true' : 'false'}
                  disabled={saving}
                  onClick={() => {
                    if (name === providers[provider] || !name.trim()) setName(providers[id])
                    setProvider(id)
                  }}
                >
                  <ProviderIcon id={id} />
                  {providers[id]}
                  {provider === id && <StatusIcon status="done" decorative />}
                </button>
              ))}
            </div>
          </div>
          <label>
            エージェント名
            <input
              required
              maxLength={64}
              value={name}
              disabled={saving}
              onInput={(event) => setName((event.target as HTMLInputElement).value)}
            />
          </label>
          <label>
            作業先
            <select ref={tree} disabled={saving || !available}>
              {project.worktrees.map((t) => (
                <option key={t.id} value={t.id} disabled={!t.available}>
                  {t.branch} · {t.path}
                  {!t.available && '（利用不可）'}
                </option>
              ))}
            </select>
          </label>
          {!available && <small>利用できる作業先がありません。</small>}
          {error && <small role="alert">{error}</small>}
          <footer>
            <button type="button" disabled={saving} onClick={() => dialog.current?.close()}>
              キャンセル
            </button>
            <button disabled={saving || !available}>{saving ? '作成中…' : '作成'}</button>
          </footer>
        </form>
        {closed.length > 0 && (
          <div class="reopen-agents">
            <strong>閉じたエージェント</strong>
            {closed.map((agent) => (
              <button
                key={agent.id}
                type="button"
                disabled={
                  saving || !project.worktrees.find((t) => t.id === agent.worktreeId)?.available
                }
                onClick={async () => {
                  setSaving(true)
                  const result = await changeAgentState(project.id, agent.id, 'reopen')
                  setSaving(false)
                  setError(result.error)
                  if (!result.error) dialog.current?.close()
                }}
              >
                <ProviderIcon id={agent.provider} />
                <span>{agent.name}</span>再開
              </button>
            ))}
          </div>
        )}
      </dialog>
    </>
  )
}
