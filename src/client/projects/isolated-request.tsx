import type { RefObject } from 'hono/jsx'
import { useState } from 'hono/jsx'
import {
  daysUntilTokenExpiry,
  expiryNoticeDays,
  isIsolatedProvider,
  maxTaskLength,
  type Folder,
} from '../../shared/isolation'
import { providerLabels, type Agent, type Provider } from '../../shared/project'
import { DialogFrame } from '../dialog'
import { ModeSwitch } from '../mode-switch'
import { ToggleSwitch } from '../toggle-switch'
import { SelectBox } from '../select-box'
import { isolationSettings } from '../settings/isolation-store'
import { remoteMcpServers } from '../settings/remote-mcp-store'
import { openSettingsPage } from '../settings/settings-page-store'
import { ThreeChoices } from '../settings/three-choices'
import { FileIcon, FolderIcon } from './file-icon'
import {
  countShown,
  foldersWithFiles,
  rootFileKey,
  rootChoice,
  selectionOf,
  targetShown,
  toShownFolders,
  type RootChoice,
  type Selection,
} from './folder-selection'
import {
  browserEnabled,
  changeEditedFolder,
  changeTask,
  chooseProvider,
  chooseShownFolders,
  createIsolatedAgent,
  creatingIsolatedAgent,
  editedFolder,
  editedPath,
  requestError,
  requestFolders,
  requestProvider,
  requestTask,
  requestTools,
  setBrowserEnabled,
  setFoldersShown,
  shownFolders,
  unavailableReason,
} from './isolated-request-store'
import { EffortSlider } from './effort-slider'
import { ModelSelect, useModelChoice } from './model-select'
import { catalog } from './models-store'
import { IsolatedToolsPage } from './isolated-tools'
import { ProviderIcon } from './provider-icons'
import { CheckMark, SubpageTitle } from './scope-parts'
import { slideMenu } from './slide-menu'
import { Spinner } from './status-icon'
import { StrokeIcon, checkIconPath } from './stroke-icon'
import { VisibleScope } from './visible-scope'
import './add-agent.css'
import './file-tree.css'
import './isolated-request.css'

const rootChoices = [
  ['none', 'すべて解除'],
  ['direct', '直下のみ'],
  ['all', 'すべて選択'],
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
      onToggle={() => setFoldersShown([folder.path], !on)}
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
        onToggle={() => setFoldersShown(foldersWithFiles(folder, edited), selection !== 'all')}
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
      <SubpageTitle title="読み取り専用" onBack={onBack} />
      <div class="dialog-body">
        <div class="scope-root">
          <span>
            {root.name} <small>ルート</small>
          </span>
          <ThreeChoices<RootChoice>
            value={rootChoice(root, shownFolders.value, edited)}
            options={rootChoices}
            onChange={(choice) => chooseShownFolders(root, choice)}
          />
        </div>
        <div class="scope-tree">
          {root.fileNames?.map((name) => (
            <ScopeRow
              key={name}
              label={name}
              depth={0}
              isFiles
              selection={shownFolders.value.has(rootFileKey(name)) ? 'all' : 'none'}
              onToggle={() =>
                setFoldersShown([rootFileKey(name)], !shownFolders.value.has(rootFileKey(name)))
              }
            />
          ))}
          {root.links?.map(({ name, target }) => {
            const key = rootFileKey(name)
            const selected = shownFolders.value.has(key)
            const missing = selected && !targetShown(target, shownFolders.value, edited)
            return (
              <ScopeRow
                key={name}
                label={name + ' → ' + target}
                detail={missing ? 'リンク先未選択' : undefined}
                depth={0}
                isFiles
                selection={missing ? 'some' : selected ? 'all' : 'none'}
                onToggle={() => setFoldersShown([key], !selected)}
              />
            )
          })}
          {root.folders.map((folder) => (
            <FolderBranch key={folder.path} folder={folder} depth={0} />
          ))}
        </div>
        <small>
          {!!root.links?.length && 'リンクはリンク先も選ぶと共有されます。'}
          作成時点の内容を読み取り専用で共有します。後から追加されたファイル、.env、node_modules、Git
          履歴、.gitignore の対象は含まれません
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
      <SubpageTitle title="読み書きフォルダー" onBack={onBack} />
      <div class="dialog-body">
        <ModeSwitch
          value={edit.creating}
          options={[
            [true, '新規作成'],
            [false, '既存から選択'],
          ]}
          onChange={(creating) => changeEditedFolder({ creating })}
        />
        {edit.creating ? (
          <>
            <label>
              場所
              <SelectBox>
                <select
                  value={edit.parent}
                  onChange={(event) =>
                    changeEditedFolder({ parent: (event.target as HTMLSelectElement).value })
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
                onInput={(event) =>
                  changeEditedFolder({ name: (event.target as HTMLInputElement).value })
                }
              />
              {editedPath.value && <small>{editedPath.value} を新規作成します</small>}
            </label>
          </>
        ) : (
          <div class="edited-list">
            {existing.map(({ path, name }) => (
              <button
                key={path}
                type="button"
                aria-pressed={edit.existing === path ? 'true' : 'false'}
                onClick={() => changeEditedFolder({ existing: path })}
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

type Subpage = 'edited' | 'shown' | 'tools'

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
  const provider = requestProvider.value
  const choice = useModelChoice(source.projectId, provider)
  const [subpage, setSubpage] = useState<Subpage | null>(null)
  const root = requestFolders.value
  const edited = editedPath.value
  const agentCreatesFolder = !!editedFolder.value.agentCreatesFolder
  const task = requestTask.value
  const saving = creatingIsolatedAgent.value
  const shown = root ? toShownFolders(root, shownFolders.value, edited) : []
  const tools = requestTools.value
  const toolNames = tools.flatMap((item) => item.tools)
  const reason = unavailableReason(provider)
  const submitDisabled =
    saving ||
    !!reason ||
    !isolationSettings.value ||
    !root ||
    (!edited && !agentCreatesFolder) ||
    catalog.value === undefined
  const openSubpage = (page: Subpage) =>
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
            model: choice.model?.id,
            effort: choice.effort,
            folder: edited,
            agentCreatesFolder,
            createsFolder: !agentCreatesFolder && editedFolder.value.creating,
            shown,
            tools,
            browserDisabled: !browserEnabled.value,
            task: task.trim(),
          })
          if (created) dialogRef.current?.close()
        }}
      >
        <strong>隔離エージェントを作成</strong>
        <div class="dialog-body">
          <div class="provider-options" role="group">
            {(Object.keys(providerLabels) as Provider[]).map((id) => (
              <button
                key={id}
                type="button"
                aria-pressed={provider === id ? 'true' : 'false'}
                disabled={saving}
                onClick={() => chooseProvider(id)}
              >
                <ProviderIcon id={id} />
                {providerLabels[id]}
              </button>
            ))}
          </div>
          {reason && (
            <div class="isolation-reason">
              <small>{reason}</small>
              {isIsolatedProvider(provider) && (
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
          {!reason && provider === 'claude' && <ExpiryNotice />}
          <label>
            指示（任意）
            <textarea
              rows={1}
              value={task}
              maxLength={maxTaskLength}
              disabled={saving}
              placeholder="例: 資料を読んで要点をまとめて"
              onInput={(event) => changeTask((event.target as HTMLTextAreaElement).value)}
            />
            <small>
              {task.trim()
                ? 'この内容のみを渡します。会話は共有されません'
                : '未入力で作成すると、新しい会話が開きます'}
            </small>
          </label>
          <div class="isolation-picker">
            <ToggleSwitch
              label="新規フォルダー作成を許可"
              on={agentCreatesFolder}
              disabled={saving}
              onChange={(on) => changeEditedFolder({ agentCreatesFolder: on })}
            />
            {!agentCreatesFolder && (
              <PickerRow
                label="読み書きフォルダー"
                value={edited || '未選択'}
                empty={!edited}
                onOpen={() => openSubpage('edited')}
              />
            )}
            <PickerRow
              label="読み取り専用"
              value={shown.length ? `${shown.length} か所` : 'なし'}
              onOpen={() => openSubpage('shown')}
            />
            {remoteMcpServers.value?.some(({ enabled }) => enabled) && (
              <PickerRow
                label="利用可能なツール"
                value={
                  toolNames.length > 1 ? `${toolNames.length}件選択` : (toolNames[0] ?? 'なし')
                }
                onOpen={() => openSubpage('tools')}
              />
            )}
            <ToggleSwitch
              label="ブラウザーで確認"
              on={browserEnabled.value}
              disabled={saving}
              onChange={setBrowserEnabled}
            />
            {(edited || agentCreatesFolder) && (
              <VisibleScope folder={edited} shown={shown} tools={tools} />
            )}
          </div>
          <ModelSelect choice={choice} saving={saving} />
          <EffortSlider choice={choice} saving={saving} />
          <small class="isolation-return">
            作業先は現在の会話と同じです。完了すると、現在の会話に通知されます
          </small>
        </div>
        {requestError.value && <small role="alert">{requestError.value}</small>}
        <footer>
          <button type="button" disabled={saving} onClick={() => dialogRef.current?.close()}>
            キャンセル
          </button>
          <button disabled={submitDisabled}>
            {saving && <Spinner />}
            {task.trim() ? '作成して委譲' : '作成'}
          </button>
        </footer>
      </form>
      {root && subpage === 'edited' && <EditedFolderPage root={root} onBack={closeSubpage} />}
      {root && subpage === 'shown' && <ShownFoldersPage root={root} onBack={closeSubpage} />}
      {subpage === 'tools' && <IsolatedToolsPage onBack={closeSubpage} />}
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
