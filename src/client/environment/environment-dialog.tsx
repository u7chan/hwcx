import { useEffect, useRef, useState } from 'hono/jsx'
import {
  maxEnvironmentKeyLength,
  minMaskedLength,
  type EnvironmentVariable,
} from '../../shared/environment'
import { DialogFrame, showDialog } from '../dialog'
import { ModeSwitch } from '../mode-switch'
import { slideMenu } from '../projects/slide-menu'
import { Spinner } from '../projects/status-icon'
import {
  StrokeIcon,
  checkIconPath,
  eyeIconPath,
  eyeOffIconPath,
  folderIconPath,
  lockIconPath,
  trashIconPath,
} from '../projects/stroke-icon'
import {
  changeDraft,
  closeEnvironmentDialog,
  editVariable,
  environmentDialog,
  environmentLoadError,
  environmentVariables,
  globalVariables,
  hasUnsavedVariable,
  loadEnvironment,
  overrideVariable,
  removeVariable,
  saveVariable,
  showEnvironmentView,
  type EnvironmentView,
} from './environment-store'
import '../projects/git-cleanup.css'
import './environment.css'

const wholeProject = 'プロジェクト全体'

type Slide = (destination: 'submenu' | 'parent', show: () => void) => void

export function VariableSummary({ variable }: { variable: EnvironmentVariable }) {
  return (
    <span class="environment-summary">
      <span class="environment-key">{variable.key}</span>
      <small>
        {variable.secret ? (
          <>
            <StrokeIcon path={lockIconPath} size={13} />
            シークレット
          </>
        ) : (
          <span class="environment-value">{variable.value}</span>
        )}
      </small>
      {variable.folder && (
        <small>
          <StrokeIcon path={folderIconPath} size={13} />
          <span class="environment-value">{variable.folder}</span>
        </small>
      )}
    </span>
  )
}

function BackHeading({
  children,
  disabled,
  onBack,
}: {
  children: string
  disabled?: boolean
  onBack: () => void
}) {
  return (
    <strong>
      <button type="button" class="dialog-back" disabled={disabled} onClick={onBack}>
        <StrokeIcon path="m15 18-6-6 6-6" />
        {children}
      </button>
    </strong>
  )
}

function VariableRows({
  title,
  variables,
  isOverridden = () => false,
  onOpen,
}: {
  title: string
  variables: EnvironmentVariable[]
  isOverridden?: (variable: EnvironmentVariable) => boolean
  onOpen: (variable: EnvironmentVariable) => void
}) {
  return (
    <section class="environment-group">
      <h3>{title}</h3>
      <div class="environment-rows">
        {variables.map((variable) => (
          <button
            key={variable.id}
            type="button"
            class="cleanup-item"
            onClick={() => onOpen(variable)}
          >
            <VariableSummary variable={variable} />
            {isOverridden(variable) && <span class="cleanup-badge">上書きあり</span>}
            <StrokeIcon path="m9 18 6-6-6-6" size={16} />
          </button>
        ))}
      </div>
    </section>
  )
}

function ProjectVariables({ slide, close }: { slide: Slide; close: () => void }) {
  const { project, view } = environmentDialog.value!
  const own =
    environmentVariables.value
      ?.filter(({ projectId }) => projectId === project!.id)
      .toSorted((a, b) => a.folder.localeCompare(b.folder)) ?? []
  const inherited = globalVariables.value ?? []
  const overriddenKeys = new Set(own.map(({ key }) => key))
  return (
    <form method="dialog" data-covered={String(view !== 'list')}>
      <strong>
        <span>{project!.name}</span>
        <small>環境変数</small>
      </strong>
      <div class="dialog-body">
        {environmentLoadError.value ? (
          <div class="cleanup-state">
            <span role="alert">{environmentLoadError.value}</span>
            <button type="button" class="cleanup-retry" onClick={() => void loadEnvironment()}>
              再試行
            </button>
          </div>
        ) : !environmentVariables.value ? (
          <div class="cleanup-state">
            <Spinner size={24} />
          </div>
        ) : own.length || inherited.length ? (
          <>
            {own.length > 0 && (
              <VariableRows
                title="このプロジェクト"
                variables={own}
                onOpen={(variable) => slide('submenu', () => editVariable(variable))}
              />
            )}
            {inherited.length > 0 && (
              <VariableRows
                title="グローバルから引き継ぎ"
                variables={inherited}
                isOverridden={({ key }) => overriddenKeys.has(key)}
                onOpen={(variable) => slide('submenu', () => overrideVariable(variable))}
              />
            )}
          </>
        ) : (
          <div class="cleanup-state">
            <span>登録した環境変数はありません</span>
            <small>追加すると、エージェントが実行するコマンドに渡せます</small>
          </div>
        )}
      </div>
      <footer>
        <button type="button" onClick={close}>
          閉じる
        </button>
        <button type="button" onClick={() => slide('submenu', () => editVariable())}>
          追加
        </button>
      </footer>
    </form>
  )
}

function ExampleKeys() {
  const { project, folders, draft } = environmentDialog.value!
  const registered = new Set(
    environmentVariables.value
      ?.filter(({ projectId, folder }) => projectId === project?.id && folder === draft.folder)
      .map(({ key }) => key),
  )
  const keys = folders
    .find(({ path }) => path === draft.folder)
    ?.exampleKeys.filter((key) => !registered.has(key))
  if (!keys?.length) return null
  return (
    <div class="environment-field">
      <span>.env.example のキー</span>
      <div class="environment-examples">
        {keys.map((key) => (
          <button
            key={key}
            type="button"
            aria-pressed={draft.key === key ? 'true' : 'false'}
            onClick={() => changeDraft({ key })}
          >
            {key}
          </button>
        ))}
      </div>
    </div>
  )
}

function ValueField() {
  const { editing, draft, saving } = environmentDialog.value!
  const [shown, setShown] = useState(false)
  const masked = draft.secret && !shown
  const tooShortToMask =
    draft.secret && draft.value.trim() && draft.value.trim().length < minMaskedLength
  return (
    <label>
      値
      <span class="environment-value-field">
        <textarea
          value={draft.value}
          rows={1}
          disabled={saving}
          data-masked={String(masked)}
          autocapitalize="none"
          autocomplete="off"
          spellcheck={false}
          placeholder={editing?.secret ? '設定済み（変えるときだけ入力）' : ''}
          onInput={(event) => changeDraft({ value: (event.target as HTMLTextAreaElement).value })}
        />
        {draft.secret && (
          <button
            type="button"
            aria-pressed={shown ? 'true' : 'false'}
            onClick={() => setShown(!shown)}
          >
            <StrokeIcon path={shown ? eyeOffIconPath : eyeIconPath} />
          </button>
        )}
      </span>
      {tooShortToMask && (
        <small>{minMaskedLength}文字未満の値は、コマンドの出力に出ても伏せ字になりません</small>
      )}
    </label>
  )
}

function VariableEditor({ slide, leave }: { slide: Slide; leave: () => void }) {
  const { project, editing, draft, saving, error } = environmentDialog.value!
  const complete = !!draft.key && (!!draft.value.trim() || !!editing?.secret)
  return (
    <form
      class="dialog-subpage"
      onSubmit={async (event) => {
        event.preventDefault()
        if (await saveVariable()) leave()
      }}
    >
      {project ? (
        <BackHeading disabled={saving} onBack={leave}>
          {editing ? '環境変数を編集' : '環境変数を追加'}
        </BackHeading>
      ) : (
        <strong>{editing ? '環境変数を編集' : '環境変数を追加'}</strong>
      )}
      <div class="dialog-body environment-editor">
        {project && (
          <div class="environment-field">
            <span>対象フォルダー</span>
            <button
              type="button"
              class="environment-folder"
              disabled={saving}
              onClick={() => slide('submenu', () => showEnvironmentView('folder'))}
            >
              <StrokeIcon path={folderIconPath} size={18} />
              <span>{draft.folder || wholeProject}</span>
              <StrokeIcon path="m9 18 6-6-6-6" size={16} />
            </button>
          </div>
        )}
        {!editing && <ExampleKeys />}
        <label>
          キー
          <input
            value={draft.key}
            disabled={saving}
            maxLength={maxEnvironmentKeyLength}
            autocapitalize="characters"
            autocomplete="off"
            spellcheck={false}
            placeholder="例: OPENAI_API_KEY"
            onInput={(event) =>
              changeDraft({ key: (event.target as HTMLInputElement).value.trim() })
            }
          />
        </label>
        {!editing && (
          <div class="environment-field">
            <span>種類</span>
            <ModeSwitch
              value={draft.secret}
              options={[
                [true, 'シークレット'],
                [false, '変数'],
              ]}
              disabled={saving}
              onChange={(secret) => changeDraft({ secret })}
            />
            <small>
              {draft.secret
                ? '保存後は値を表示しません。コマンドの出力に出た値も伏せます'
                : '値を画面に表示します。ポート番号など、見えてもよい値に使います'}
            </small>
          </div>
        )}
        <ValueField />
        {editing && (
          <button
            type="button"
            class="environment-remove"
            disabled={saving}
            onClick={() => slide('submenu', () => showEnvironmentView('remove'))}
          >
            <StrokeIcon path={trashIconPath} size={18} />
            環境変数を削除
          </button>
        )}
      </div>
      {error && <small role="alert">{error}</small>}
      <footer>
        <button type="button" disabled={saving} onClick={leave}>
          キャンセル
        </button>
        <button disabled={saving || !hasUnsavedVariable.value || !complete}>
          {saving && <Spinner />}
          保存
        </button>
      </footer>
    </form>
  )
}

function FolderPicker({ slide }: { slide: Slide }) {
  const { folders, draft } = environmentDialog.value!
  const [text, setText] = useState('')
  const typed = text.trim().replace(/^\/+|\/+$/g, '')
  const paths = [...new Set(['', ...folders.map(({ path }) => path), draft.folder])]
  const matches = paths.filter((path) => path.toLowerCase().includes(typed.toLowerCase()))
  const choose = (folder: string) =>
    slide('parent', () => {
      changeDraft({ folder })
      showEnvironmentView('edit')
    })
  return (
    <form class="dialog-subpage" onSubmit={(event) => event.preventDefault()}>
      <BackHeading onBack={() => slide('parent', () => showEnvironmentView('edit'))}>
        対象フォルダー
      </BackHeading>
      <div class="dialog-body">
        <input
          value={text}
          autocapitalize="none"
          autocomplete="off"
          spellcheck={false}
          placeholder="絞り込むか、パスを入力"
          onInput={(event) => setText((event.target as HTMLInputElement).value)}
        />
        <div class="cleanup-list">
          {(typed ? matches.filter(Boolean) : matches).map((path) => (
            <button
              key={path}
              type="button"
              class="cleanup-item environment-folder-choice"
              aria-pressed={draft.folder === path ? 'true' : 'false'}
              onClick={() => choose(path)}
            >
              <span>{path || wholeProject}</span>
              {draft.folder === path && <StrokeIcon path={checkIconPath} size={18} />}
            </button>
          ))}
          {typed && !paths.includes(typed) && (
            <button
              type="button"
              class="cleanup-item environment-folder-choice"
              onClick={() => choose(typed)}
            >
              <span>「{typed}」を使う</span>
            </button>
          )}
        </div>
        <small class="cleanup-confirm-note">配下のフォルダーで実行したコマンドにも渡されます</small>
      </div>
    </form>
  )
}

function RemoveConfirmation({ slide, leave }: { slide: Slide; leave: () => void }) {
  const { editing, saving, error } = environmentDialog.value!
  const back = () => slide('parent', () => showEnvironmentView('edit'))
  return (
    <form
      class="dialog-subpage"
      onSubmit={async (event) => {
        event.preventDefault()
        if (await removeVariable()) leave()
      }}
    >
      <BackHeading disabled={saving} onBack={back}>
        削除の確認
      </BackHeading>
      <div class="dialog-body">
        <span>「{editing?.key}」を削除しますか？</span>
        <small class="cleanup-confirm-note">
          値は元に戻せません。起動中のサーバーは、止めるまで今の値を使い続けます
        </small>
      </div>
      {error && <small role="alert">{error}</small>}
      <footer>
        <button type="button" disabled={saving} onClick={back}>
          戻る
        </button>
        <button class="danger" disabled={saving}>
          {saving && <Spinner />}
          削除する
        </button>
      </footer>
    </form>
  )
}

export function EnvironmentDialog() {
  const dialog = useRef<HTMLDialogElement>(null)
  const state = environmentDialog.value
  const opened = !!state
  useEffect(() => {
    if (opened && dialog.current && !dialog.current.open) showDialog(dialog.current)
  }, [opened])

  const view: EnvironmentView = state?.view ?? 'list'
  const slide: Slide = (destination, show) => slideMenu(dialog.current!, destination, show)
  const close = () => dialog.current?.close()
  const leave = () => {
    if (!dialog.current?.open) return
    if (state?.project) slide('parent', () => showEnvironmentView('list'))
    else close()
  }

  return (
    <DialogFrame
      dialogRef={dialog}
      className="git-cleanup environment-dialog"
      closesOnOutsideTap={view === 'list'}
      preventCancel={!!state?.saving || hasUnsavedVariable.value}
      onClose={closeEnvironmentDialog}
    >
      {state?.project && <ProjectVariables slide={slide} close={close} />}
      {view === 'edit' && <VariableEditor key="edit" slide={slide} leave={leave} />}
      {view === 'folder' && <FolderPicker key="folder" slide={slide} />}
      {view === 'remove' && <RemoveConfirmation key="remove" slide={slide} leave={leave} />}
    </DialogFrame>
  )
}
