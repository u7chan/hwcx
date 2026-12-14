import { useRef, useState } from 'hono/jsx'
import { remoteName } from '../../shared/remote'
import { GitHubIcon } from './github-icon'
import { ActionIcon } from './action-icon'
import { loadDirectory, registerProject } from './projects-store'
import './add-project.css'

const icons = {
  home: 'M3 10 12 3l9 7v11H3z M9 21v-8h6v8',
  folder: 'M2 6a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2z',
  git: 'M6 8v8m0-8a2.5 2.5 0 1 0 0-5 2.5 2.5 0 1 0 0 5m0 8a2.5 2.5 0 1 0 0 5 2.5 2.5 0 1 0 0-5M18 8a2.5 2.5 0 1 0 0-5 2.5 2.5 0 1 0 0 5v1q0 5-6 5t-6 2',
  next: 'm9 6 6 6-6 6',
  registered: 'm4 12 5 5L20 6',
}
function Icon({ name }: { name: keyof typeof icons }) {
  return (
    <svg
      aria-hidden="true"
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.8"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path d={icons[name]} />
    </svg>
  )
}

type Directory = Awaited<ReturnType<typeof loadDirectory>>
export function AddProject() {
  const dialog = useRef<HTMLDialogElement>(null)
  const [folder, setFolder] = useState<Directory>(undefined)
  const [remote, setRemote] = useState(false)
  const [url, setUrl] = useState('')
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const busy = loading || saving
  const name = remoteName(url.trim())
  const parts = folder ? folder.path.slice(folder.root.length).split('/') : []
  const ready = folder && (remote ? !!name : folder.status === 'git' || folder.status === 'remote')
  async function browse(path: string) {
    setError('')
    setLoading(true)
    const data = await loadDirectory(path)
    if (data) setFolder(data)
    else setError('フォルダーを開けませんでした')
    setLoading(false)
  }
  return (
    <>
      <button
        type="button"
        class="project-action"
        disabled={loading}
        aria-label="プロジェクトを追加"
        onClick={() => {
          setRemote(false)
          setFolder(undefined)
          setUrl('')
          dialog.current?.showModal()
          void browse('')
        }}
      >
        <ActionIcon />
      </button>
      <dialog
        class="agent-dialog create-agent project-picker"
        ref={dialog}
        aria-label="プロジェクトを追加"
        onCancel={(event: Event) => {
          if (saving) event.preventDefault()
        }}
      >
        <form
          onSubmit={async (event) => {
            event.preventDefault()
            if (!ready || busy || !folder) return
            setSaving(true)
            const message = await registerProject(folder.path, remote ? url.trim() : undefined)
            setSaving(false)
            setError(message)
            if (!message) dialog.current?.close()
          }}
        >
          <strong>プロジェクトを追加</strong>
          <div class="project-modes mode-switch" role="group" aria-label="登録方法">
            {['ローカル', 'リモート'].map((label, i) => (
              <button
                key={label}
                type="button"
                disabled={saving}
                aria-pressed={remote === (i === 1) ? 'true' : 'false'}
                onClick={() => {
                  setRemote(i === 1)
                  setError('')
                }}
              >
                {label}
              </button>
            ))}
          </div>
          {remote && (
            <label>
              リポジトリ URL
              <input
                value={url}
                disabled={saving}
                autoCapitalize="none"
                spellcheck={false}
                placeholder="git@github.com:owner/repo.git"
                onInput={(event) => {
                  setUrl((event.target as HTMLInputElement).value)
                  setError('')
                }}
              />
              {url.trim() && !name && (
                <small role="alert">HTTPS または SSH の URL を入力してください</small>
              )}
            </label>
          )}
          {folder && (
            <div class="picker-body">
              <small>{remote ? 'クローン先の親フォルダー' : 'Git リポジトリを選択'}</small>
              <nav aria-label="現在のフォルダー">
                {parts.map((part, i) => (
                  <button
                    type="button"
                    key={i}
                    aria-label={i ? part : parts.length === 1 ? 'ホーム ' + folder.root : 'ホーム'}
                    disabled={busy || i === parts.length - 1}
                    onClick={() => browse(folder.root + parts.slice(0, i + 1).join('/'))}
                  >
                    {i ? (
                      <>
                        <Icon name="next" />
                        {part}
                      </>
                    ) : (
                      <>
                        <Icon name="home" />
                        {parts.length === 1 && <span>{folder.root}</span>}
                      </>
                    )}
                  </button>
                ))}
              </nav>
              <div class="folders" key={folder.path}>
                {folder.entries.map((entry) => (
                  <button
                    key={entry.name}
                    type="button"
                    disabled={busy}
                    onClick={() => browse(folder.path + '/' + entry.name)}
                  >
                    {entry.status === 'remote' ? <GitHubIcon /> : <Icon name={entry.status} />}
                    <span>{entry.name}</span>
                    {entry.status !== 'folder' && (
                      <small>{entry.status === 'registered' ? '登録済み' : 'Git'}</small>
                    )}
                    <Icon name="next" />
                  </button>
                ))}
                {!folder.entries.length && <small>サブフォルダーはありません</small>}
              </div>
              {remote && name && (
                <small>
                  保存先　~{parts.join('/')}/{name}
                </small>
              )}
              {!remote && folder.status === 'registered' && (
                <small>このリポジトリは登録済みです</small>
              )}
            </div>
          )}
          {loading && <small role="status">読み込み中…</small>}
          {error && <small role="alert">{error}</small>}
          <footer>
            <button type="button" disabled={saving} onClick={() => dialog.current?.close()}>
              キャンセル
            </button>
            <button disabled={!ready || busy}>
              {remote ? (saving ? 'クローン中…' : 'クローン') : saving ? '登録中…' : '登録'}
            </button>
          </footer>
        </form>
      </dialog>
    </>
  )
}
