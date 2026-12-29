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
  maxSourceMessageLength,
  type DelegationTrigger,
} from '../../shared/delegation'
import { githubRepositoryUrl } from '../../shared/remote'
import { compactionLengthsText } from '../settings/app-settings-store'
import { delegationPrompts, delegationPromptsError } from '../settings/delegation-prompts-store'
import { currentBranch } from './branch'
import { ProviderIcon } from './provider-icons'
import { closeNextAgentDialog, createAgent, nextAgentDialog } from './projects-store'
import { EffortSlider } from './effort-slider'
import { ModelSelect, useModelChoice } from './model-select'
import { catalog } from './models-store'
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

const defaultPermissionModes: Record<Provider, PermissionMode> = {
  codex: 'bypass',
  claude: 'auto',
  agy: 'bypass',
}

const permissionModesWithoutLastChoices: Record<Provider, PermissionMode> = {
  codex: 'ask',
  claude: 'auto',
  agy: 'edits',
}

const permissionHints: Record<Provider, Partial<Record<PermissionMode, string>>> = {
  codex: {
    'read-only': 'ファイルの変更には確認が必要です',
    ask: '必要なときに確認しながら進めます',
    bypass: 'サンドボックスと確認を無効にします',
  },
  claude: {
    ask: '編集やコマンドの前に確認します',
    auto: '確認を減らし、危険な操作は自動で止めます',
    bypass: 'ツールの使用確認を省略します',
  },
  agy: {
    edits: 'ファイルの編集は確認せずに進めます',
    bypass: 'ツールの使用確認を省略します',
  },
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
  initialSourceMessage,
  onSourceMessageChange,
  onDelegated,
  open,
  onClose,
}: {
  dialogRef: RefObject<HTMLDialogElement | null>
  project: Project
  delegationSource?: Agent
  initialSourceMessage?: string
  onSourceMessageChange?: (message: string) => void
  onDelegated?: (sourceMessage: string, awaitsSourceMessage: boolean) => void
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
          initialSourceMessage={initialSourceMessage}
          onSourceMessageChange={onSourceMessageChange}
          onDelegated={onDelegated}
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
  initialSourceMessage = '',
  onSourceMessageChange,
  onDelegated,
  saving,
  setSaving,
  dialogRef,
}: {
  project: Project
  delegationSource?: Agent
  initialSourceMessage?: string
  onSourceMessageChange?: (message: string) => void
  onDelegated?: (sourceMessage: string, awaitsSourceMessage: boolean) => void
  saving: boolean
  setSaving: (saving: boolean) => void
  dialogRef: RefObject<HTMLDialogElement | null>
}) {
  const fixedWorktreeId = delegationSource?.worktreeId
  const read = (key: string) => readLastChoice(project.id + ':' + key)
  const save = (key: string, value: string) => saveLastChoice(project.id + ':' + key, value)
  function savedChoices(id: Provider) {
    const mode = read('permission:' + id)
    const defaultMode = (
      lastChoicesLoaded.value ? defaultPermissionModes : permissionModesWithoutLastChoices
    )[id]
    return {
      permissionMode: isPermissionMode(id, mode) && mode !== 'bypass' ? mode : defaultMode,
      skillsOn: read('skills:' + id) !== 'off',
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
  const choice = useModelChoice(project.id, provider)
  const { model, effort } = choice
  function selectProvider(id: Provider) {
    const choices = savedChoices(id)
    setProvider(id)
    setPermissionMode(choices.permissionMode)
    setSkillsOn(choices.skillsOn)
    if (id !== provider) setCompactionPostponed(false)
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
  const [name, setName] = useState('')
  const advancedChanged =
    !!name.trim() || (canDisableSkills(provider) && !skillsOn) || compactionPostponed || remoteMcpOn
  const waitingForModel = catalog.value === undefined
  const registeredPrompts = delegationPrompts.value
  const prompts = [...(registeredPrompts ?? []), connectionCheckPrompt]
  const [savedPromptId, setSavedPromptId] = useState(() => readLastChoice('delegation-prompt'))
  const prompt =
    savedPromptId === withoutPrompt
      ? undefined
      : (prompts.find(({ id }) => id === savedPromptId) ?? prompts[0])
  const waitingForPrompts = !!delegationSource && !registeredPrompts && !!prompt
  const [message, setMessage] = useState('')
  const [sourceMessage, setSourceMessage] = useState(initialSourceMessage)
  const sourceMessageTooLong =
    !!delegationSource && !!prompt && sourceMessage.length > maxSourceMessageLength
  const sourceBusy = working.value || blocked.value
  const onGitHub =
    project.repository.kind === 'remote' && !!githubRepositoryUrl(project.repository.url)
  const [reserving, setReserving] = useState(() => working.value || !!initialSourceMessage.trim())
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
          sourceMessage: sourceMessage.trim(),
          trigger: reserving ? trigger : undefined,
        }
      : undefined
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
          if (waitingForModel || waitingForPrompts || sourceMessageTooLong || saving || !available)
            return
          setSaving(true)
          const { error: failure = '', awaitsSourceMessage = false } = await createAgent(
            project.id,
            {
              name: name.trim() || providers[provider],
              provider,
              permissionMode,
              skillsDisabled: canDisableSkills(provider) && !skillsOn,
              compactionPostponed,
              model: model?.id,
              effort,
              remoteMcpNames: remoteMcpOn ? remoteMcpNames : [],
              worktreeId: newTree ? 'new' : (tree.current?.value ?? available.id),
              delegation,
              sourceAgentId: delegation ? undefined : delegationSource?.id,
            },
          )
          setSaving(false)
          setError(failure)
          if (failure) return
          if (delegation) onDelegated?.(delegation.sourceMessage, awaitsSourceMessage)
          dialogRef.current?.close()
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
          {delegation && (
            <label>
              この会話への伝言（任意）
              <textarea
                value={sourceMessage}
                rows={1}
                maxLength={maxSourceMessageLength}
                disabled={saving}
                placeholder="例: ここまでの変更で PR を出して"
                onInput={(event) => {
                  const { value } = event.target as HTMLTextAreaElement
                  setSourceMessage(value)
                  onSourceMessageChange?.(value)
                  setError('')
                }}
              />
              {sourceMessageTooLong ? (
                <small role="alert">
                  {maxSourceMessageLength}文字以内にしてください（現在{sourceMessage.length}文字）
                </small>
              ) : (
                sourceMessage.trim() && (
                  <small>
                    {reserving && !sourceBusy
                      ? 'すぐにこの会話へ送り、その作業が終わってから依頼します'
                      : '依頼するときに、この会話へ送ります'}
                  </small>
                )
              )}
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
                  {!sourceBusy && !sourceMessage.trim() && (
                    <small>今は作業していないため、次に頼む作業の完了を待ちます</small>
                  )}
                  {!onGitHub && <small>PR を待てるのは GitHub のリポジトリだけです</small>}
                </>
              )}
            </div>
          )}
          {delegation && prompt?.acceptsMessage && (
            <label class="recipient-message">
              依頼先への追加メッセージ（任意）
              <textarea
                value={message}
                rows={1}
                maxLength={maxDelegationMessageLength}
                disabled={saving}
                placeholder="例: 互換性を重点的に見てほしい"
                onInput={(event) => setMessage((event.target as HTMLTextAreaElement).value)}
              />
            </label>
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
          <ModelSelect choice={choice} saving={saving} />
          <EffortSlider choice={choice} saving={saving} />
          <div class="permission-picker" data-permission-mode={permissionMode}>
            権限モード
            <ModeSwitch
              value={permissionMode}
              options={permissionModes[provider].map((mode) => [mode, permissionLabels[mode]])}
              disabled={saving}
              onChange={(mode) => {
                save('permission:' + provider, mode)
                setPermissionMode(mode)
              }}
            />
            <small class="permission-hint">{permissionHints[provider][permissionMode]}</small>
            {permissionUnsaved ? (
              <small>権限モードの選択を保存できませんでした</small>
            ) : (
              !lastChoicesLoaded.value && <small>前回の選択を読み込めませんでした</small>
            )}
          </div>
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
              {canDisableSkills(provider) && (
                <ToggleSwitch
                  label="スキル"
                  on={skillsOn}
                  disabled={saving}
                  onChange={(on) => {
                    save('skills:' + provider, on ? 'on' : 'off')
                    setSkillsOn(on)
                  }}
                />
              )}
              {remoteMcpError.value ? (
                <small>{remoteMcpError.value}</small>
              ) : (
                !!enabledRemoteMcpServers.length && (
                  <div class="remote-mcp-picker">
                    <ToggleSwitch
                      label="動的 MCP"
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
                  disabled={saving}
                  onChange={setCompactionPostponed}
                />
                <small>{compactionLengthsText(provider)}トークンで圧縮</small>
              </div>
            </div>
          </details>
        </div>
        {error && <small role="alert">{error}</small>}
        <footer>
          <button type="button" disabled={saving} onClick={() => dialogRef.current?.close()}>
            キャンセル
          </button>
          <button
            disabled={
              saving || !available || waitingForModel || waitingForPrompts || sourceMessageTooLong
            }
          >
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
