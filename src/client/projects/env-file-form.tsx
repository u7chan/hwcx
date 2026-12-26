import { useEffect, useId, useRef } from 'hono/jsx'
import {
  addRow,
  type EnvEditor,
  envEditor,
  envLoadError,
  type EnvRow,
  isChanged,
  loadEnvFile,
  reloadAfterConflict,
  saveEnvFile,
  setDraft,
  setKey,
  setProblem,
  toggleShown,
  undoRow,
} from './env-file-store'
import { filePreview } from './file-preview-store'
import { Notice } from './notice'
import { Spinner } from './status-icon'
import {
  StrokeIcon,
  eyeIconPath,
  eyeOffIconPath,
  infoIconPath,
  lockIconPath,
  plusIconPath,
  warningIconPath,
} from './stroke-icon'
import './env-file-form.css'

const undoIconPath = 'M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3'
const removeIconPath = 'M6 6l12 12M18 6 6 18'

function placeholderOf({ added, draft, value }: EnvRow) {
  if (added) return '値'
  if (draft === '') return '空の値で上書き'
  return value === '' ? '未設定' : '••••••••'
}

function rejectLineBreaks(event: ClipboardEvent, row: EnvRow) {
  if (!/[\r\n]/.test(event.clipboardData?.getData('text').trim() ?? '')) return
  event.preventDefault()
  setProblem(row.id, '複数行の値は貼り付けられません')
}

function KeyInput({ row }: { row: EnvRow }) {
  const input = useRef<HTMLInputElement>(null)
  function reveal() {
    const row = input.current?.closest('.env-row')
    if (!row?.contains(document.activeElement)) input.current?.focus()
    row?.scrollIntoView({ block: 'center' })
  }
  useEffect(() => {
    if (!row.key) reveal()
  }, [])
  useEffect(() => {
    if (row.problem) reveal()
  }, [row.problem])
  return (
    <div class="env-field">
      <input
        ref={input}
        value={row.key}
        placeholder="KEY_NAME"
        autocapitalize="characters"
        autocomplete="off"
        spellcheck={false}
        onInput={(event) => setKey(row.id, (event.currentTarget as HTMLInputElement).value.trim())}
      />
    </div>
  )
}

function Row({ row, creating }: { row: EnvRow; creating: boolean }) {
  const id = useId()
  const changed = isChanged(row)
  return (
    <div
      class="env-row"
      data-changed={String(changed && !creating)}
      data-invalid={String(!!row.problem)}
    >
      <div class="env-row-heading">
        <label for={id}>{row.added ? '新しいキー' : row.key}</label>
        {changed && !creating && <small>{row.added ? '追加' : '変更あり'}</small>}
      </div>
      {row.added && <KeyInput row={row} />}
      {row.multiline ? (
        <div class="env-field env-locked">
          <StrokeIcon path={lockIconPath} size={18} />
          複数行の値のため編集できません
        </div>
      ) : (
        <div class="env-field">
          <input
            id={id}
            value={row.draft ?? (row.shown ? (row.value ?? '') : '')}
            placeholder={placeholderOf(row)}
            data-masked={String(!row.shown)}
            autocapitalize="none"
            autocomplete="off"
            spellcheck={false}
            enterkeyhint="done"
            onInput={(event) => setDraft(row.id, (event.currentTarget as HTMLInputElement).value)}
            onPaste={(event: ClipboardEvent) => rejectLineBreaks(event, row)}
          />
          {changed && (
            <button type="button" onClick={() => undoRow(row.id)}>
              <StrokeIcon path={row.added ? removeIconPath : undoIconPath} />
            </button>
          )}
          <button
            type="button"
            aria-pressed={row.shown ? 'true' : 'false'}
            onClick={() => void toggleShown(row)}
          >
            <StrokeIcon path={row.shown ? eyeOffIconPath : eyeIconPath} />
          </button>
        </div>
      )}
      {row.problem && <p role="alert">{row.problem}</p>}
    </div>
  )
}

function statusText({ version, rows, status, error }: EnvEditor) {
  if (error) return { text: error }
  if (status === 'conflict')
    return { text: 'ほかで変更されています', detail: '入力中の変更は残ります' }
  if (status === 'saved')
    return { text: '保存しました', detail: '反映するにはサーバーを再起動してください' }
  if (version) return { text: `${rows.filter(isChanged).length}件の変更` }
  const empty = rows.filter((row) => !row.multiline && !(row.draft ?? row.value)).length
  return { text: 'まだ作成していません', detail: empty ? `未入力 ${empty}件` : undefined }
}

function SaveBar({ editor }: { editor: EnvEditor }) {
  const { version, rows, status, error } = editor
  if (version && !status && !error && !rows.some(isChanged)) return null
  const { text, detail } = statusText(editor)
  const conflicted = status === 'conflict'
  return (
    <footer class="env-save" data-failed={String(!!error || conflicted)}>
      {status === 'saved' && <StrokeIcon path="m5 12.5 4.5 4.5L19 7.5" size={24} />}
      <span role="status">
        {text}
        {detail && <small>{detail}</small>}
      </span>
      {status !== 'saved' && (
        <button
          type="button"
          disabled={status === 'saving'}
          onClick={() => (conflicted ? reloadAfterConflict() : void saveEnvFile())}
        >
          {conflicted ? '読み込む' : version ? '保存' : '作成'}
        </button>
      )}
    </footer>
  )
}

function NotIgnoredNotice({ creating }: { creating: boolean }) {
  return (
    <div class="env-notice" data-tone={creating ? 'info' : 'warning'}>
      <StrokeIcon path={creating ? infoIconPath : warningIconPath} size={22} />
      <span>
        <b>.gitignore に入っていません</b>
        {creating
          ? '作成時に、このサーバーの Git だけで除外します。.gitignore は変わりません'
          : 'コミットされる恐れがあります。ワークツリーの削除もできなくなります'}
      </span>
    </div>
  )
}

export function EnvFileForm() {
  const editor = envEditor.value
  if (envLoadError.value)
    return (
      <Notice icon="failed" text={envLoadError.value}>
        <button type="button" onClick={() => void loadEnvFile(filePreview.peek()!.path)}>
          再試行
        </button>
      </Notice>
    )
  if (!editor)
    return (
      <p class="preview-notice">
        <Spinner size={24} />
      </p>
    )
  return (
    <form
      class="env-form"
      key={editor.id}
      onSubmit={(event) => {
        event.preventDefault()
        ;(document.activeElement as HTMLElement | null)?.blur()
      }}
    >
      <fieldset disabled={editor.status === 'saving'}>
        {!editor.ignored && <NotIgnoredNotice creating={!editor.version} />}
        {editor.rows.map((row) => (
          <Row key={row.id} row={row} creating={!editor.version} />
        ))}
        <button type="button" class="env-add" onClick={addRow}>
          <StrokeIcon path={plusIconPath} />
          キーを追加
        </button>
      </fieldset>
      <SaveBar editor={editor} />
    </form>
  )
}
