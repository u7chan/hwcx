import { showDialog } from '../dialog'
import { Spinner } from './status-icon'
import { useRef, useState } from 'hono/jsx'
import { remoteName } from '../../shared/remote'
import { ModeSwitch } from '../mode-switch'
import { GitHubIcon } from './github-icon'
import { StrokeIcon } from './stroke-icon'
import { loadDirectory, registerProject } from './projects-store'
import { showMessage } from '../dialog-store'
import { readLastChoice, saveLastChoice } from '../settings/last-choices-store'
import './add-project.css'

const icons = {
  home: 'M3 10 12 3l9 7v11H3z M9 21v-8h6v8',
  folder: 'M2 6a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2z',
  git: 'M6 8v8m0-8a2.5 2.5 0 1 0 0-5 2.5 2.5 0 1 0 0 5m0 8a2.5 2.5 0 1 0 0 5 2.5 2.5 0 1 0 0-5M18 8a2.5 2.5 0 1 0 0-5 2.5 2.5 0 1 0 0 5v1q0 5-6 5t-6 2',
  next: 'm9 6 6 6-6 6',
  selected: 'm4 12 5 5L20 6',
}

const addProjectIconPath =
  'M2 6a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2z M12 10v6 M9 13h6'

const lastFolderKey = 'project-folder'

function isRepository(status: string) {
  return status === 'git' || status === 'remote'
}

type Directory = Awaited<ReturnType<typeof loadDirectory>>
export function AddProject() {
  const dialog = useRef<HTMLDialogElement>(null)
  const [folder, setFolder] = useState<Directory>(undefined)
  const [selected, setSelected] = useState('')
  const [remote, setRemote] = useState(false)
  const [url, setUrl] = useState('')
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const busy = loading || saving
  const name = remoteName(url.trim())
  const parts = folder ? folder.path.slice(folder.root.length).split('/') : []
  const repository = selected
    ? folder!.path + '/' + selected
    : folder && isRepository(folder.status)
      ? folder.path
      : ''
  const ready = !!folder && (remote ? !!name : !!repository)
  async function browse(path: string, fallback?: string) {
    setError('')
    setSelected('')
    setLoading(true)
    const data =
      (await loadDirectory(path)) ??
      (fallback === undefined ? undefined : await loadDirectory(fallback))
    if (data) setFolder(data)
    else setError('フォルダーを開けませんでした')
    setLoading(false)
  }
  async function register(path: string, cloneUrl?: string, initialize = false) {
    setSaving(true)
    const message = await registerProject(path, cloneUrl, initialize)
    setSaving(false)
    setError(message)
    if (message) return
    saveLastChoice(lastFolderKey, cloneUrl ? path : path.slice(0, path.lastIndexOf('/')))
    dialog.current?.close()
  }
  return (
    <span class="dialog-group">
      <button
        type="button"
        class="project-action"
        disabled={loading}
        onClick={() => {
          setRemote(false)
          setFolder(undefined)
          setUrl('')
          showDialog(dialog.current)
          void browse(readLastChoice(lastFolderKey), '')
        }}
      >
        <StrokeIcon path={addProjectIconPath} size={22} />
      </button>
      <dialog
        class="agent-dialog create-agent project-picker"
        ref={dialog}
        onCancel={(event: Event) => {
          if (saving) event.preventDefault()
        }}
      >
        <form
          onSubmit={(event) => {
            event.preventDefault()
            if (!ready || busy || !folder) return
            void register(remote ? folder.path : repository, remote ? url.trim() : undefined)
          }}
        >
          <strong>プロジェクトを追加</strong>
          <div class="dialog-body" key={folder?.path}>
            <ModeSwitch
              value={remote}
              options={[
                [false, 'フォルダーから'],
                [true, 'URL から'],
              ]}
              disabled={saving}
              onChange={(cloning) => {
                setRemote(cloning)
                setSelected('')
                setError('')
              }}
            />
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
                <nav>
                  {parts.map((part, i) => (
                    <button
                      type="button"
                      key={i}
                      disabled={busy || i === parts.length - 1}
                      onClick={() => browse(folder.root + parts.slice(0, i + 1).join('/'))}
                    >
                      {i ? (
                        <>
                          <StrokeIcon path={icons.next} />
                          {part}
                        </>
                      ) : (
                        <>
                          <StrokeIcon path={icons.home} />
                          {parts.length === 1 && <span>{folder.root}</span>}
                        </>
                      )}
                    </button>
                  ))}
                </nav>
                <div class="folders" key={folder.path}>
                  {folder.entries.map((entry) => {
                    const selectable = !remote && isRepository(entry.status)
                    return (
                      <button
                        key={entry.name}
                        type="button"
                        disabled={busy || (!remote && entry.status === 'registered')}
                        aria-pressed={
                          selectable ? (selected === entry.name ? 'true' : 'false') : undefined
                        }
                        onClick={() => {
                          if (!selectable) return browse(folder.path + '/' + entry.name)
                          setSelected(selected === entry.name ? '' : entry.name)
                          setError('')
                        }}
                      >
                        {entry.status === 'remote' ? (
                          <GitHubIcon />
                        ) : (
                          <StrokeIcon path={entry.status === 'folder' ? icons.folder : icons.git} />
                        )}
                        <span>{entry.name}</span>
                        {entry.status === 'registered' && <small>登録済み</small>}
                        {selected === entry.name && <StrokeIcon path={icons.selected} />}
                        {(remote || entry.status === 'folder') && <StrokeIcon path={icons.next} />}
                      </button>
                    )
                  })}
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
                {!remote && folder.initializable && (
                  <button
                    type="button"
                    class="initialize"
                    disabled={busy}
                    onClick={() =>
                      showMessage(`「${parts.at(-1)}」を Git で初期化して登録しますか？`, {
                        description: 'このフォルダーで git init を実行します',
                        label: '初期化する',
                        onConfirm: () => register(folder.path, undefined, true),
                      })
                    }
                  >
                    このフォルダーを Git で初期化して登録
                  </button>
                )}
              </div>
            )}
            {loading && (
              <small role="status">
                <Spinner />
              </small>
            )}
          </div>
          {error && <small role="alert">{error}</small>}
          <footer>
            <button type="button" disabled={saving} onClick={() => dialog.current?.close()}>
              キャンセル
            </button>
            <button disabled={!ready || busy}>
              {saving && <Spinner />}
              {remote ? 'クローン' : '登録'}
            </button>
          </footer>
        </form>
      </dialog>
    </span>
  )
}
