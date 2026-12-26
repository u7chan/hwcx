import { showDialog } from '../dialog'
import { ActionIcon } from './action-icon'
import { Spinner } from './status-icon'
import { type RefObject, useEffect, useRef, useState } from 'hono/jsx'
import {
  providerLabels as providers,
  permissionLabels,
  permissionModes,
  isPermissionMode,
  isProvider,
  canDisableSkills,
  canPostponeCompaction,
  detachedHead,
  type Agent,
  type PermissionMode,
  type Project,
  type Provider,
  type Worktree,
} from '../../shared/project'
import {
  connectionCheckPrompt,
  delegationTriggers,
  maxDelegationMessageLength,
  type DelegationTrigger,
} from '../../shared/delegation'
import { githubRepositoryUrl } from '../../shared/remote'
import { compactionLengthsText } from '../settings/app-settings-store'
import { delegationPrompts, delegationPromptsError } from '../settings/delegation-prompts-store'
import { currentBranch } from './branch'
import { ProviderIcon } from './provider-icons'
import { closeNextAgentDialog, createAgent, nextAgentDialog } from './projects-store'
import { catalog, loadModels } from './models-store'
import { ModeSwitch } from '../mode-switch'
import { SelectBox } from '../select-box'
import { ToggleSwitch } from '../toggle-switch'
import {
  loadRemoteMcpServers,
  remoteMcpError,
  remoteMcpServers,
} from '../settings/remote-mcp-store'
import {
  lastChoicesLoaded,
  readLastChoice,
  saveLastChoice,
  unsavedChoices,
} from '../settings/last-choices-store'
import { DelegationPickerRow, DelegationPickerSubpage } from './delegation-picker'
import { DelegationTriggerIcon, triggerLabels } from './delegation-trigger'
import { blocked, working } from './history-store'
import { RemoteMcpPickerRow, RemoteMcpPickerSubpage } from './remote-mcp-picker'
import { slideMenu } from './slide-menu'
import { StrokeIcon } from './stroke-icon'
import './add-agent.css'

const withoutPrompt = 'none'

const triggerHints: Record<DelegationTrigger, string> = {
  pullRequest:
    '作業が終わったとき、新しいコミットのある未マージの PR があれば送ります。なければ、次に作業が終わるまで待ちます',
  completed: '作業が終わったら送ります。質問して止まったときも送ります',
}

function worktreeLabel({ branch, path }: Worktree) {
  return branch === detachedHead ? branch + '（' + path.split('/').pop() + '）' : branch
}

export function AddAgent({ project }: { project: Project }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [adding, setAdding] = useState(false)
  return (
    <span class="dialog-group">
      <button
        type="button"
        class="project-action"
        onClick={() => {
          setAdding(true)
          void loadRemoteMcpServers()
          showDialog(dialog.current)
        }}
      >
        <ActionIcon />
      </button>
      <AddAgentDialog
        dialogRef={dialog}
        project={project}
        open={adding}
        onClose={() => setAdding(false)}
      />
    </span>
  )
}

export function NextAgentDialog() {
  const dialog = useRef<HTMLDialogElement>(null)
  const state = nextAgentDialog.value
  const open = !!state?.open

  useEffect(() => {
    if (open) showDialog(dialog.current)
  }, [open])

  return (
    state && (
      <AddAgentDialog
        dialogRef={dialog}
        project={state.project}
        open={open}
        onClose={closeNextAgentDialog}
      />
    )
  )
}

export function AddAgentDialog({
  dialogRef,
  project,
  delegationSource,
  open,
  onClose,
}: {
  dialogRef: RefObject<HTMLDialogElement | null>
  project: Project
  delegationSource?: Agent
  open: boolean
  onClose: () => void
}) {
  const [saving, setSaving] = useState(false)
  return (
    <dialog
      class="agent-dialog create-agent"
      ref={dialogRef}
      onClose={onClose}
      onCancel={(event: Event) => {
        if (saving) event.preventDefault()
      }}
    >
      {open && (
        <AddAgentForm
          project={project}
          delegationSource={delegationSource}
          saving={saving}
          setSaving={setSaving}
          dialogRef={dialogRef}
        />
      )}
    </dialog>
  )
}

function AddAgentForm({
  project,
  delegationSource,
  saving,
  setSaving,
  dialogRef,
}: {
  project: Project
  delegationSource?: Agent
  saving: boolean
  setSaving: (saving: boolean) => void
  dialogRef: RefObject<HTMLDialogElement | null>
}) {
  const fixedWorktreeId = delegationSource?.worktreeId
  const read = (key: string) => readLastChoice(project.id + ':' + key)
  const save = (key: string, value: string) => saveLastChoice(project.id + ':' + key, value)
  function savedChoices(id: Provider) {
    const mode = read('permission:' + id)
    const [firstMode, secondMode] = permissionModes[id]
    const defaultMode = firstMode === 'bypass' && !lastChoicesLoaded.value ? secondMode : firstMode
    const savedModelId = read('model:' + id)
    return {
      permissionMode: isPermissionMode(id, mode) && mode !== 'bypass' ? mode : defaultMode,
      skillsOn: read('skills:' + id) !== 'off',
      modelId: savedModelId,
      level: read('effort:' + id + ':' + savedModelId),
      remoteMcpChoice: read('remote-mcp:' + id) ? read('remote-mcp:' + id).split(',') : undefined,
    }
  }
  const [provider, setProvider] = useState<Provider>(() => {
    const saved = read('provider')
    return isProvider(saved) ? saved : 'codex'
  })
  const [initial] = useState(() => savedChoices(provider))
  const [permissionMode, setPermissionMode] = useState<PermissionMode>(initial.permissionMode)
  const permissionUnsaved = project.id + ':permission:' + provider in unsavedChoices.value
  const [skillsOn, setSkillsOn] = useState(initial.skillsOn)
  const [compactionPostponed, setCompactionPostponed] = useState(false)
  const [modelId, setModelId] = useState(initial.modelId)
  const [level, setLevel] = useState(initial.level)
  const models = catalog.value?.[provider]
  const model = models?.find((m) => m.id === modelId)
  const efforts = model?.efforts ?? []
  const effort = efforts.includes(level) ? level : (model?.defaultEffort ?? efforts[0])
  const index = effort ? efforts.indexOf(effort) : 0
  function selectModel(id: Provider, value: string) {
    setModelId(value)
    setLevel(read('effort:' + id + ':' + value))
  }
  function selectProvider(id: Provider) {
    const choices = savedChoices(id)
    setProvider(id)
    setPermissionMode(choices.permissionMode)
    setSkillsOn(choices.skillsOn)
    if (id !== provider) setCompactionPostponed(false)
    setModelId(choices.modelId)
    setLevel(choices.level)
    setRemoteMcpChoice(choices.remoteMcpChoice)
  }
  const [remoteMcpOn, setRemoteMcpOn] = useState(false)
  const [subpage, setSubpage] = useState<'delegation' | 'remote-mcp' | null>(null)
  const [remoteMcpChoice, setRemoteMcpChoice] = useState(initial.remoteMcpChoice)
  const enabledRemoteMcpServers = remoteMcpServers.value?.filter(({ enabled }) => enabled) ?? []
  const registeredMcpNames = enabledRemoteMcpServers.map(({ name }) => name)
  const remoteMcpNames = remoteMcpChoice
    ? registeredMcpNames.filter((name) => remoteMcpChoice.includes(name))
    : registeredMcpNames
  const advancedChanged = !skillsOn || compactionPostponed || remoteMcpOn
  const waitingForModel = !!modelId && catalog.value === undefined
  const registeredPrompts = delegationPrompts.value
  const prompts = [...(registeredPrompts ?? []), connectionCheckPrompt]
  const [savedPromptId, setSavedPromptId] = useState(() => readLastChoice('delegation-prompt'))
  const prompt =
    savedPromptId === withoutPrompt
      ? undefined
      : (prompts.find(({ id }) => id === savedPromptId) ?? prompts[0])
  const waitingForPrompts = !!delegationSource && !registeredPrompts && !!prompt
  const [message, setMessage] = useState('')
  const onGitHub =
    project.repository.kind === 'remote' && !!githubRepositoryUrl(project.repository.url)
  const [reserving, setReserving] = useState(working.value)
  const [preferredTrigger, setPreferredTrigger] = useState(() =>
    readLastChoice('delegation-trigger'),
  )
  const trigger: DelegationTrigger =
    onGitHub && preferredTrigger !== 'completed' ? 'pullRequest' : 'completed'
  const delegation =
    delegationSource && prompt
      ? {
          sourceAgentId: delegationSource.id,
          promptId: prompt.id,
          message: prompt.acceptsMessage ? message : undefined,
          trigger: reserving ? trigger : undefined,
        }
      : undefined
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [preferNewTree, setPreferNewTree] = useState(read('worktree-mode') !== 'existing')
  const canCreateTree = !!project.worktreeBase
  const newTree = !fixedWorktreeId && preferNewTree && canCreateTree
  const available = project.worktrees.find(
    (t) => t.available && (!fixedWorktreeId || t.id === fixedWorktreeId),
  )
  const tree = useRef<HTMLSelectElement>(null)
  const closeSubpage = () => slideMenu(dialogRef.current!, 'parent', () => setSubpage(null))
  return (
    <>
      <form
        data-covered={String(!!subpage)}
        onSubmit={async (event) => {
          event.preventDefault()
          if (waitingForModel || waitingForPrompts || saving || !available) return
          setSaving(true)
          const failure = await createAgent(project.id, {
            name: name.trim() || providers[provider],
            provider,
            permissionMode,
            skillsDisabled: canDisableSkills(provider) && !skillsOn,
            compactionPostponed: canPostponeCompaction(provider) && compactionPostponed,
            model: model?.id,
            effort,
            remoteMcpNames: remoteMcpOn ? remoteMcpNames : [],
            worktreeId: newTree ? 'new' : (tree.current?.value ?? available.id),
            delegation,
          })
          setSaving(false)
          setError(failure)
          if (!failure) dialogRef.current?.close()
        }}
      >
        <strong>{project.name} にエージェントを追加</strong>
        <div class="dialog-body">
          {delegationSource && (
            <DelegationPickerRow
              prompt={prompt}
              disabled={saving}
              onOpen={() =>
                slideMenu(dialogRef.current!, 'submenu', () => setSubpage('delegation'))
              }
            />
          )}
          {waitingForPrompts && delegationPromptsError.value && (
            <small role="alert">{delegationPromptsError.value}</small>
          )}
          {delegationSource && prompt?.sourceInstruction && (
            <small>この会話にも、あなたの発言で指示を送ります</small>
          )}
          {delegationSource && prompt?.acceptsMessage && (
            <label>
              追加メッセージ（任意）
              <textarea
                value={message}
                rows={3}
                maxLength={maxDelegationMessageLength}
                disabled={saving}
                placeholder="例: 互換性が崩れていないかを重点的に見てほしい"
                onInput={(event) => setMessage((event.target as HTMLTextAreaElement).value)}
              />
            </label>
          )}
          {delegation && (
            <div class="delegation-timing">
              送るタイミング
              <ModeSwitch
                value={reserving}
                options={[
                  [false, 'すぐ送る'],
                  [true, '完了後に送る'],
                ]}
                disabled={saving}
                onChange={(reserve) => {
                  setReserving(reserve)
                  setError('')
                }}
              />
              {reserving && (
                <>
                  <ModeSwitch
                    value={trigger}
                    options={delegationTriggers.map((id) => [
                      id,
                      <>
                        <DelegationTriggerIcon trigger={id} />
                        {triggerLabels[id]}
                      </>,
                      id === 'pullRequest' && !onGitHub,
                    ])}
                    disabled={saving}
                    onChange={(selected) => {
                      setPreferredTrigger(selected)
                      if (onGitHub) saveLastChoice('delegation-trigger', selected)
                      setError('')
                    }}
                  />
                  <small>エージェントは今すぐ起動します。{triggerHints[trigger]}</small>
                  {!working.value && !blocked.value && (
                    <small>今は作業していないため、次に頼む作業の完了を待ちます</small>
                  )}
                  {!onGitHub && <small>PR を待てるのは GitHub のリポジトリだけです</small>}
                </>
              )}
            </div>
          )}
          <div class="provider-options" role="group">
            {(Object.keys(providers) as Provider[]).map((id) => (
              <button
                key={id}
                type="button"
                aria-pressed={provider === id ? 'true' : 'false'}
                disabled={saving}
                onClick={() => {
                  save('provider', id)
                  selectProvider(id)
                }}
              >
                <ProviderIcon id={id} />
                {providers[id]}
              </button>
            ))}
          </div>
          {!available ? (
            <small>利用できる作業先がありません</small>
          ) : !fixedWorktreeId && (canCreateTree || project.worktrees.length > 1) ? (
            <div class="worktree-picker">
              作業先
              {canCreateTree && (
                <ModeSwitch
                  value={newTree}
                  options={[
                    [true, '新しく作る'],
                    [false, '既存を使う'],
                  ]}
                  disabled={saving}
                  onChange={(createTree) => {
                    setPreferNewTree(createTree)
                    save('worktree-mode', createTree ? 'new' : 'existing')
                    setError('')
                  }}
                />
              )}
              <SelectBox hidden={newTree}>
                <select ref={tree} disabled={saving}>
                  {project.worktrees.map((t) => (
                    <option key={t.id} value={t.id} disabled={!t.available}>
                      {worktreeLabel(t)}
                      {!t.available && '（利用不可）'}
                    </option>
                  ))}
                </select>
              </SelectBox>
              {newTree ? (
                <small>{project.worktreeBase} からワークツリーを自動作成</small>
              ) : (
                !canCreateTree && <small>新しいワークツリーは初回コミット後に作れます</small>
              )}
            </div>
          ) : (
            <div class="worktree-picker">
              <div class="fixed-worktree">
                <span>作業先</span>
                <strong>
                  {worktreeLabel({
                    ...available,
                    branch: currentBranch(project.id, available.id, available.branch),
                  })}
                </strong>
              </div>
              {!canCreateTree && <small>新しいワークツリーは初回コミット後に作れます</small>}
            </div>
          )}
          {models?.length ? (
            <label>
              モデル
              <SelectBox>
                <select
                  disabled={saving}
                  value={model?.id ?? ''}
                  onChange={(e) => {
                    const value = (e.target as HTMLSelectElement).value
                    save('model:' + provider, value)
                    selectModel(provider, value)
                  }}
                >
                  <option value="">CLI の設定を使う</option>
                  {models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </SelectBox>
            </label>
          ) : catalog.value === undefined ? (
            <small>
              <Spinner />
            </small>
          ) : (
            <>
              <small>モデル一覧を取得できないため、CLI の設定を使います</small>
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
                エフォート <strong key={effort}>{effort}</strong>
              </div>
              {efforts.length > 1 && (
                <div class="effort-slider">
                  <div class="effort-track" aria-hidden="true">
                    <div
                      data-max={index === efforts.length - 1 ? 'true' : 'false'}
                      style={{ width: (index * 100) / (efforts.length - 1) + '%' }}
                    >
                      {effort !== 'none' && effort !== 'minimal' && effort !== 'low' && (
                        <span class="effort-stars" data-effort={effort} />
                      )}
                    </div>
                    {efforts.map((e, i) => (
                      <i key={e} style={{ left: (i * 100) / (efforts.length - 1) + '%' }} />
                    ))}
                  </div>
                  <input
                    type="range"
                    aria-valuetext={effort}
                    min={0}
                    max={efforts.length - 1}
                    step={1}
                    value={index}
                    disabled={saving}
                    onInput={(e) => {
                      const value = efforts[(e.target as HTMLInputElement).valueAsNumber]!
                      setLevel(value)
                      save('effort:' + provider + ':' + modelId, value)
                    }}
                  />
                </div>
              )}
            </div>
          )}
          <label>
            権限モード
            <SelectBox>
              <select
                disabled={saving}
                value={permissionMode}
                onChange={(e) => {
                  const mode = (e.target as HTMLSelectElement).value
                  if (!isPermissionMode(provider, mode)) return
                  save('permission:' + provider, mode)
                  setPermissionMode(mode)
                }}
              >
                {permissionModes[provider].map((mode) => (
                  <option key={mode} value={mode}>
                    {permissionLabels[mode]}
                  </option>
                ))}
              </select>
            </SelectBox>
            {permissionMode === 'bypass' && (
              <small class="permission-warning">
                {provider === 'codex'
                  ? 'サンドボックスと確認を無効にします'
                  : 'ツールの使用確認を省略します'}
              </small>
            )}
            {permissionUnsaved ? (
              <small>権限モードの選択を保存できませんでした</small>
            ) : (
              !lastChoicesLoaded.value && <small>前回の選択を読み込めませんでした</small>
            )}
          </label>
          <label>
            エージェント名
            <input
              maxLength={64}
              placeholder={
                delegation ? '未入力の場合は依頼の名前を使用' : '未入力の場合はモデル名を使用'
              }
              value={name}
              disabled={saving}
              onInput={(event) => setName((event.target as HTMLInputElement).value)}
            />
          </label>
          <details
            class="advanced-settings"
            onToggle={(event: Event) => {
              const details = event.currentTarget as HTMLDetailsElement
              if (details.open) details.scrollIntoView({ block: 'nearest' })
            }}
          >
            <summary>
              <StrokeIcon path="m9 6 6 6-6 6" size={16} />
              詳細設定
              {advancedChanged && <span class="advanced-changed">変更あり</span>}
            </summary>
            <div class="advanced-content">
              <ToggleSwitch
                label="スキル"
                on={skillsOn}
                disabled={saving || !canDisableSkills(provider)}
                onChange={(on) => {
                  save('skills:' + provider, on ? 'on' : 'off')
                  setSkillsOn(on)
                }}
              />
              {remoteMcpError.value ? (
                <small>{remoteMcpError.value}</small>
              ) : (
                !!enabledRemoteMcpServers.length && (
                  <div class="remote-mcp-picker">
                    <ToggleSwitch
                      label="HWCX に登録した MCP"
                      on={remoteMcpOn}
                      disabled={saving}
                      onChange={setRemoteMcpOn}
                    />
                    {remoteMcpOn && (
                      <RemoteMcpPickerRow
                        selectedNames={remoteMcpNames}
                        disabled={saving}
                        onOpen={() =>
                          slideMenu(dialogRef.current!, 'submenu', () => setSubpage('remote-mcp'))
                        }
                      />
                    )}
                  </div>
                )
              )}
              <div class="compaction-picker">
                自動圧縮
                <ModeSwitch
                  value={compactionPostponed}
                  options={[
                    [false, '標準'],
                    [true, '長め'],
                  ]}
                  disabled={saving || !canPostponeCompaction(provider)}
                  onChange={setCompactionPostponed}
                />
                <small>
                  {canPostponeCompaction(provider)
                    ? compactionLengthsText.value + 'トークンで圧縮'
                    : 'Claude Code だけで選べます'}
                </small>
              </div>
            </div>
          </details>
        </div>
        {error && <small role="alert">{error}</small>}
        <footer>
          <button type="button" disabled={saving} onClick={() => dialogRef.current?.close()}>
            キャンセル
          </button>
          <button disabled={saving || !available || waitingForModel || waitingForPrompts}>
            {saving && <Spinner />}
            {delegation ? (reserving ? '依頼を予約' : '作成して依頼') : '作成'}
          </button>
        </footer>
      </form>
      {subpage === 'delegation' && (
        <DelegationPickerSubpage
          prompts={prompts}
          selected={prompt}
          onSelect={(selected) => {
            const id = selected?.id ?? withoutPrompt
            saveLastChoice('delegation-prompt', id)
            setSavedPromptId(id)
            setError('')
            closeSubpage()
          }}
          onBack={closeSubpage}
        />
      )}
      {subpage === 'remote-mcp' && (
        <RemoteMcpPickerSubpage
          servers={enabledRemoteMcpServers}
          selectedNames={remoteMcpNames}
          onChange={(names) => {
            save('remote-mcp:' + provider, names.join(','))
            setRemoteMcpChoice(names)
          }}
          onBack={() => closeSubpage()}
        />
      )}
    </>
  )
}
