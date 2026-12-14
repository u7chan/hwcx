import { ActionIcon } from './action-icon'
import { StatusIcon } from './status-icon'
import { useRef, useState } from 'hono/jsx'
import type { Project, Provider } from '../../shared/project'
import { ProviderIcon } from './provider-icons'
import { createAgent, catalog, loadModels } from './projects-store'

const providers = { codex: 'Codex', claude: 'Claude Code', agy: 'Antigravity' }

export function AddAgent({ project }: { project: Project }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [provider, setProvider] = useState<Provider>('codex')
  const [modelId, setModelId] = useState('')
  const [level, setLevel] = useState('')
  const models = catalog.value?.[provider]
  const model = models?.find((m) => m.id === modelId)
  const efforts = model?.efforts ?? []
  const effort = efforts.includes(level) ? level : (model?.defaultEffort ?? efforts[0])
  const index = effort ? efforts.indexOf(effort) : 0
  function resetModel(id = '') {
    setModelId(id)
    setLevel('')
  }
  const [name, setName] = useState(providers.codex)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [newTree, setNewTree] = useState(false)
  const available = project.worktrees.find((t) => t.available)
  const canCreate = available && (!newTree || project.worktreeBase)
  const tree = useRef<HTMLSelectElement>(null)
  return (
    <>
      <button
        type="button"
        class="project-action"
        aria-label={project.name + ' にエージェントを追加'}
        onClick={() => {
          setNewTree(false)
          resetModel()
          setProvider('codex')
          setName(providers.codex)
          setError('')
          if (tree.current) tree.current.value = available?.id ?? ''
          dialog.current?.showModal()
        }}
      >
        <ActionIcon />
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
            if ((modelId && !model) || saving || !tree.current || !canCreate) return
            if (!name.trim()) return setError('名前を入力してください')
            setSaving(true)
            const message = await createAgent(project.id, {
              name: name.trim(),
              provider,
              model: model?.id,
              effort,
              worktreeId: newTree ? 'new' : tree.current.value,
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
                    if (provider !== id) resetModel()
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
          {models?.length ? (
            <label>
              モデル
              <select
                disabled={saving}
                value={modelId}
                onChange={(e) => resetModel((e.target as HTMLSelectElement).value)}
              >
                <option value="">CLI の設定を使う</option>
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </label>
          ) : catalog.value === undefined ? (
            <small>モデルを取得中…</small>
          ) : (
            <>
              <small>モデル一覧を取得できないため、CLI の設定を使います。</small>
              {catalog.value === null && (
                <button type="button" onClick={loadModels}>
                  モデルを再取得
                </button>
              )}
            </>
          )}
          {effort && (
            <div class="effort-control">
              <div>
                エフォート <strong>{effort}</strong>
              </div>
              {efforts.length > 1 && (
                <div class="effort-slider">
                  <div class="effort-track" aria-hidden="true">
                    <div
                      data-max={index === efforts.length - 1 ? 'true' : 'false'}
                      style={{ width: (index * 100) / (efforts.length - 1) + '%' }}
                    />
                    {efforts.map((e, i) => (
                      <i key={e} style={{ left: (i * 100) / (efforts.length - 1) + '%' }} />
                    ))}
                  </div>
                  <input
                    type="range"
                    aria-label="エフォート"
                    aria-valuetext={effort}
                    min={0}
                    max={efforts.length - 1}
                    step={1}
                    value={index}
                    disabled={saving}
                    onInput={(e) =>
                      setLevel(efforts[(e.target as HTMLInputElement).valueAsNumber]!)
                    }
                  />
                </div>
              )}
            </div>
          )}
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
          <div class="worktree-picker">
            作業先
            <div class="project-modes mode-switch" role="group" aria-label="作業先">
              {['新規作成', '既存'].map((label, i) => (
                <button
                  key={label}
                  type="button"
                  disabled={saving || !available}
                  aria-pressed={newTree === (i === 0) ? 'true' : 'false'}
                  onClick={() => {
                    setNewTree(i === 0)
                    setError('')
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
            <select
              aria-label="既存のワークツリー"
              hidden={newTree}
              ref={tree}
              disabled={saving || !available}
            >
              {project.worktrees.map((t) => (
                <option key={t.id} value={t.id} disabled={!t.available}>
                  {t.branch} · {t.path}
                  {!t.available && '（利用不可）'}
                </option>
              ))}
            </select>
            {newTree && (
              <small>
                {project.worktreeBase
                  ? project.worktreeBase + ' からワークツリーを自動作成'
                  : '新規作成には最初のコミットが必要です。'}
              </small>
            )}
          </div>
          {!available && <small>利用できる作業先がありません。</small>}
          {error && <small role="alert">{error}</small>}
          <footer>
            <button type="button" disabled={saving} onClick={() => dialog.current?.close()}>
              キャンセル
            </button>
            <button disabled={saving || !available || (!!modelId && !model)}>
              {saving ? '作成中…' : '作成'}
            </button>
          </footer>
        </form>
      </dialog>
    </>
  )
}
