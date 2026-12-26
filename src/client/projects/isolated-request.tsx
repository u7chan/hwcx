import type { RefObject } from 'hono/jsx'
import { useState } from 'hono/jsx'
import {
  daysUntilTokenExpiry,
  expiryNoticeDays,
  maxTaskLength,
  type Folder,
} from '../../shared/isolation'
import { providerLabels, type Agent, type Model, type Provider } from '../../shared/project'
import { DialogFrame } from '../dialog'
import { ModeSwitch } from '../mode-switch'
import { SelectBox } from '../select-box'
import { isolationSettings } from '../settings/isolation-store'
import { readLastChoice, saveLastChoice } from '../settings/last-choices-store'
import { openSettingsPage } from '../settings/settings-page-store'
import { ThreeChoices } from '../settings/three-choices'
import { FileIcon, FolderIcon } from './file-icon'
import {
  countShown,
  foldersWithFiles,
  rootChoice,
  selectionOf,
  toShownFolders,
  type RootChoice,
  type Selection,
} from './folder-selection'
import {
  createIsolatedAgent,
  creatingIsolatedAgent,
  editedFolder,
  editedPath,
  requestError,
  requestFolders,
  requestTask,
  shownFolders,
} from './isolated-request-store'
import { catalog } from './models-store'
import { ProviderIcon } from './provider-icons'
import { slideMenu } from './slide-menu'
import { Spinner } from './status-icon'
import { StrokeIcon, checkIconPath } from './stroke-icon'
import { VisibleScope } from './visible-scope'
import './add-agent.css'
import './file-tree.css'
import './isolated-request.css'

const rootChoices = [
  ['none', 'すべて外す'],
  ['direct', '直下だけ'],
  ['all', 'すべて選ぶ'],
] as const satisfies readonly (readonly [RootChoice, string])[]

function PickerRow({
  label,
  value,
  empty = false,
  onOpen,
}: {
  label: string
  value: string
  empty?: boolean
  onOpen: () => void
}) {
  return (
    <button
      type="button"
      class="picker-row"
      disabled={creatingIsolatedAgent.value || !requestFolders.value}
      onClick={onOpen}
    >
      <span class="picker-label">{label}</span>
      <span class="picker-selection" data-empty={String(empty)}>
        {value}
      </span>
      <StrokeIcon path="m9 18 6-6-6-6" size={16} />
    </button>
  )
}

function SubpageTitle({ title, onBack }: { title: string; onBack: () => void }) {
  return (
    <strong>
      <button type="button" class="dialog-back" onClick={onBack}>
        <StrokeIcon path="m15 18-6-6 6-6" />
        {title}
      </button>
    </strong>
  )
}

function CheckMark({ selection }: { selection: Selection }) {
  return (
    <span class="scope-check" data-selection={selection}>
      {selection !== 'none' && (
        <StrokeIcon
          path={selection === 'all' ? checkIconPath : 'M5 12h14'}
          size={16}
          strokeWidth={3}
        />
      )}
    </span>
  )
}

function ScopeRow({
  label,
  detail,
  depth,
  selection,
  expanded,
  isFiles = false,
  edited = false,
  onExpand,
  onToggle,
}: {
  label: string
  detail?: string
  depth: number
  selection: Selection
  expanded?: boolean
  isFiles?: boolean
  edited?: boolean
  onExpand?: () => void
  onToggle: () => void
}) {
  return (
    <div class="row-line scope-row" style={{ '--depth': String(depth) }} data-selection={selection}>
      <button
        type="button"
        class="tree-row"
        aria-expanded={onExpand ? String(!!expanded) : undefined}
        disabled={edited}
        onClick={onExpand ?? onToggle}
      >
        {onExpand && <StrokeIcon path="m9 6 6 6-6 6" size={18} strokeWidth={2} />}
        {isFiles ? <FileIcon name="" /> : <FolderIcon open={!!expanded} />}
        <span class="file-name">{label}</span>
        {detail && <span class="scope-detail">{detail}</span>}
      </button>
      {edited ? (
        <span class="scope-edited">編集</span>
      ) : (
        <button
          type="button"
          class="scope-toggle"
          aria-pressed={selection === 'all' ? 'true' : 'false'}
          onClick={onToggle}
        >
          <CheckMark selection={selection} />
        </button>
      )}
    </div>
  )
}

function toggle(paths: string[], on: boolean) {
  const next = new Set(shownFolders.value)
  for (const path of paths) {
    if (on) next.add(path)
    else next.delete(path)
  }
  shownFolders.value = next
}

function DirectFilesRow({ folder, depth }: { folder: Folder; depth: number }) {
  if (!folder.files) return null
  const on = shownFolders.value.has(folder.path)
  return (
    <ScopeRow
      label="直下のファイル"
      detail={`${folder.files} 件`}
      depth={depth}
      selection={on ? 'all' : 'none'}
      isFiles
      onToggle={() => toggle([folder.path], !on)}
    />
  )
}

function FolderBranch({ folder, depth }: { folder: Folder; depth: number }) {
  const [open, setOpen] = useState(false)
  const edited = editedPath.value
  const selection = selectionOf(folder, shownFolders.value, edited)
  const count = countShown(folder, shownFolders.value, edited)
  const isEdited = folder.path === edited
  return (
    <>
      <ScopeRow
        label={folder.name}
        detail={selection === 'some' ? `${count.shown} / ${count.total}` : undefined}
        depth={depth}
        selection={selection}
        expanded={open}
        edited={isEdited}
        onExpand={folder.folders.length && !isEdited ? () => setOpen(!open) : undefined}
        onToggle={() => toggle(foldersWithFiles(folder, edited), selection !== 'all')}
      />
      {open && !isEdited && (
        <>
          <DirectFilesRow folder={folder} depth={depth + 1} />
          {folder.folders.map((child) => (
            <FolderBranch key={child.path} folder={child} depth={depth + 1} />
          ))}
        </>
      )}
    </>
  )
}

function ShownFoldersPage({ root, onBack }: { root: Folder; onBack: () => void }) {
  const edited = editedPath.value
  return (
    <form class="dialog-subpage scope-page">
      <SubpageTitle title="見せるフォルダー" onBack={onBack} />
      <div class="dialog-body">
        <div class="scope-root">
          <span>
            {root.name} <small>ルート</small>
          </span>
          <ThreeChoices<RootChoice>
            value={rootChoice(root, shownFolders.value, edited)}
            options={rootChoices}
            onChange={(choice) => {
              shownFolders.value = new Set(
                choice === 'all'
                  ? foldersWithFiles(root, edited)
                  : choice === 'direct' && root.files
                    ? ['']
                    : [],
              )
            }}
          />
        </div>
        <div class="scope-tree">
          <DirectFilesRow folder={root} depth={0} />
          {root.folders.map((folder) => (
            <FolderBranch key={folder.path} folder={folder} depth={0} />
          ))}
        </div>
        <small>
          今の内容を読み取り専用で見せます。後から増えたファイル、.env、node_modules、Git
          の履歴、Git で無視しているファイルは見えません
        </small>
      </div>
      <footer>
        <button type="button" onClick={onBack}>
          完了
        </button>
      </footer>
    </form>
  )
}

function EditedFolderPage({ root, onBack }: { root: Folder; onBack: () => void }) {
  const edit = editedFolder.value
  const change = (changes: Partial<typeof edit>) => {
    editedFolder.value = { ...edit, ...changes }
  }
  const existing = root.folders.flatMap((folder) =>
    folder.folders.length ? folder.folders : [folder],
  )
  return (
    <form
      class="dialog-subpage edited-page"
      onSubmit={(event) => {
        event.preventDefault()
        onBack()
      }}
    >
      <SubpageTitle title="編集するフォルダー" onBack={onBack} />
      <div class="dialog-body">
        <ModeSwitch
          value={edit.creating}
          options={[
            [true, '新しく作る'],
            [false, '既存を使う'],
          ]}
          onChange={(creating) => change({ creating })}
        />
        {edit.creating ? (
          <>
            <label>
              場所
              <SelectBox>
                <select
                  value={edit.parent}
                  onChange={(event) =>
                    change({ parent: (event.target as HTMLSelectElement).value })
                  }
                >
                  <option value="">{root.name}（ルート）</option>
                  {root.folders.map(({ path }) => (
                    <option key={path} value={path}>
                      {path}
                    </option>
                  ))}
                </select>
              </SelectBox>
            </label>
            <label>
              フォルダー名
              <input
                value={edit.name}
                maxLength={64}
                placeholder="例: drum-pad"
                autocomplete="off"
                autocapitalize="none"
                onInput={(event) => change({ name: (event.target as HTMLInputElement).value })}
              />
              {editedPath.value && <small>{editedPath.value} を空のフォルダーとして作ります</small>}
            </label>
          </>
        ) : (
          <div class="edited-list">
            {existing.map(({ path, name }) => (
              <button
                key={path}
                type="button"
                aria-pressed={edit.existing === path ? 'true' : 'false'}
                onClick={() => change({ existing: path })}
              >
                <FolderIcon open={false} />
                <span>
                  {path !== name && <small>{path.slice(0, -name.length)}</small>}
                  {name}
                </span>
                {edit.existing === path && <StrokeIcon path={checkIconPath} size={18} />}
              </button>
            ))}
          </div>
        )}
      </div>
      <footer>
        <button>完了</button>
      </footer>
    </form>
  )
}

function preferredEffort({ efforts, defaultEffort }: Model, saved: string) {
  return efforts.includes(saved) ? saved : (defaultEffort ?? efforts[0])
}

function unavailableReason(provider: Provider) {
  if (provider !== 'claude') return `${providerLabels[provider]} の隔離モードはまだ使えません`
  const claude = isolationSettings.value?.claude
  if (!claude) return ''
  if (!claude.enabled) return 'Claude Code の隔離モードがオフです'
  return claude.tokenRegisteredAt ? '' : '長期トークンが未登録です'
}

function ExpiryNotice() {
  const registeredAt = isolationSettings.value?.claude.tokenRegisteredAt
  if (!registeredAt) return null
  const days = daysUntilTokenExpiry(registeredAt)
  if (days > expiryNoticeDays) return null
  return (
    <small class="isolation-expiry">
      {days < 0
        ? '長期トークンの期限が切れている可能性があります'
        : `長期トークンの期限の目安まで、あと ${days} 日です`}
    </small>
  )
}

function RequestForm({
  source,
  dialogRef,
}: {
  source: Agent & { projectId: string }
  dialogRef: RefObject<HTMLDialogElement | null>
}) {
  const modelKey = source.projectId + ':model:claude'
  const [provider, setProvider] = useState<Provider>('claude')
  const [modelId, setModelId] = useState(readLastChoice(modelKey))
  const [subpage, setSubpage] = useState<'edited' | 'shown' | null>(null)
  const root = requestFolders.value
  const edited = editedPath.value
  const task = requestTask.value
  const saving = creatingIsolatedAgent.value
  const shown = root ? toShownFolders(root, shownFolders.value, edited) : []
  const models = catalog.value?.[provider] ?? []
  const model = models.find(({ id }) => id === modelId)
  const savedEffort = readLastChoice(`${source.projectId}:effort:${provider}:${modelId}`)
  const reason = unavailableReason(provider)
  const submitDisabled =
    saving || !!reason || !isolationSettings.value || !root || !edited || !catalog.value
  const openSubpage = (page: 'edited' | 'shown') =>
    slideMenu(dialogRef.current!, 'submenu', () => setSubpage(page))
  const closeSubpage = () => slideMenu(dialogRef.current!, 'parent', () => setSubpage(null))
  return (
    <>
      <form
        data-covered={String(!!subpage)}
        onSubmit={async (event) => {
          event.preventDefault()
          if (submitDisabled) return
          const created = await createIsolatedAgent(source, {
            provider,
            model: model?.id,
            effort: model && preferredEffort(model, savedEffort),
            folder: edited,
            createsFolder: editedFolder.value.creating,
            shown,
            task: task.trim(),
          })
          if (created) dialogRef.current?.close()
        }}
      >
        <strong>隔離エージェントに依頼</strong>
        <div class="dialog-body">
          <div class="provider-options" role="group">
            {(Object.keys(providerLabels) as Provider[]).map((id) => (
              <button
                key={id}
                type="button"
                aria-pressed={provider === id ? 'true' : 'false'}
                disabled={saving}
                onClick={() => setProvider(id)}
              >
                <ProviderIcon id={id} />
                {providerLabels[id]}
              </button>
            ))}
          </div>
          {reason && (
            <div class="isolation-reason">
              <small>{reason}</small>
              {provider === 'claude' && (
                <button
                  type="button"
                  onClick={() => {
                    dialogRef.current?.close()
                    openSettingsPage('isolation')
                  }}
                >
                  設定を開く
                </button>
              )}
            </div>
          )}
          {!reason && <ExpiryNotice />}
          <label>
            お題（任意）
            <textarea
              class="task-field"
              rows={1}
              value={task}
              maxLength={maxTaskLength}
              disabled={saving}
              placeholder="例: ドラムパッドを作って"
              onInput={(event) => {
                requestTask.value = (event.target as HTMLTextAreaElement).value
              }}
            />
            <small>
              {task.trim()
                ? '渡すのはこの内容だけです。今の会話は渡しません'
                : '空のまま作成すると、新しい会話を開いて頼めます'}
            </small>
          </label>
          <div class="isolation-picker">
            <PickerRow
              label="編集するフォルダー"
              value={edited || '選んでください'}
              empty={!edited}
              onOpen={() => openSubpage('edited')}
            />
            <PickerRow
              label="見せるフォルダー"
              value={shown.length ? `${shown.length} か所` : 'なし'}
              onOpen={() => openSubpage('shown')}
            />
            {edited && <VisibleScope folder={edited} shown={shown} />}
          </div>
          <label>
            モデル
            <SelectBox>
              <select
                value={model?.id ?? ''}
                disabled={saving}
                onChange={(event) => {
                  const { value } = event.target as HTMLSelectElement
                  saveLastChoice(modelKey, value)
                  setModelId(value)
                }}
              >
                <option value="">CLI の設定を使う</option>
                {models.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </SelectBox>
          </label>
          <small class="isolation-return">
            作業先は今の会話と同じです。できあがったら、今の会話に知らせます
          </small>
        </div>
        {requestError.value && <small role="alert">{requestError.value}</small>}
        <footer>
          <button type="button" disabled={saving} onClick={() => dialogRef.current?.close()}>
            キャンセル
          </button>
          <button disabled={submitDisabled}>
            {saving && <Spinner />}
            {task.trim() ? '作成して依頼' : '作成'}
          </button>
        </footer>
      </form>
      {root && subpage === 'edited' && <EditedFolderPage root={root} onBack={closeSubpage} />}
      {root && subpage === 'shown' && <ShownFoldersPage root={root} onBack={closeSubpage} />}
    </>
  )
}

export function IsolatedRequestDialog({
  dialogRef,
  source,
  open,
  onClose,
}: {
  dialogRef: RefObject<HTMLDialogElement | null>
  source: Agent & { projectId: string }
  open: boolean
  onClose: () => void
}) {
  return (
    <DialogFrame
      dialogRef={dialogRef}
      className="create-agent isolated-request"
      preventCancel={creatingIsolatedAgent.value}
      onClose={onClose}
    >
      {open && <RequestForm source={source} dialogRef={dialogRef} />}
    </DialogFrame>
  )
}
