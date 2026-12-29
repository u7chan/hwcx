import { useEffect, useRef, useState } from 'hono/jsx'
import { canDisableSkills, type Agent, type CurrentSettings } from '../../shared/project'
import { DialogFrame, showDialog } from '../dialog'
import { remoteMcpError, remoteMcpServers } from '../settings/remote-mcp-store'
import { agentSettingsDialog, closeAgentSettings } from './agent-settings-store'
import { ToggleSwitch } from '../toggle-switch'
import { EffortSlider } from './effort-slider'
import { ModelSelect, useAgentModelChoice } from './model-select'
import { PermissionPicker } from './permission-picker'
import { restartWithSettings } from './projects-store'
import { RemoteMcpPicker, RemoteMcpPickerSubpage } from './remote-mcp-picker'
import { slideMenu } from './slide-menu'
import { Spinner } from './status-icon'
import './agent-settings.css'

type DialogRef = { current: HTMLDialogElement | null }

export function AgentSettingsDialog() {
  const dialog = useRef<HTMLDialogElement>(null)
  const [saving, setSaving] = useState(false)
  const state = agentSettingsDialog.value
  const open = !!state?.open

  useEffect(() => {
    if (open) showDialog(dialog.current)
  }, [open])

  return (
    <DialogFrame
      dialogRef={dialog}
      className="create-agent agent-settings"
      preventCancel={saving}
      onClose={closeAgentSettings}
    >
      {state?.open && !state.current && (
        <form method="dialog">
          <strong>設定を変更</strong>
          <div class="dialog-body">
            <small>
              <Spinner />
            </small>
          </div>
          <footer>
            <button>キャンセル</button>
          </footer>
        </form>
      )}
      {state?.open && state.current && (
        <AgentSettingsForm
          shown={state.current}
          dialogRef={dialog}
          agent={state.agent}
          saving={saving}
          setSaving={setSaving}
        />
      )}
    </DialogFrame>
  )
}

function AgentSettingsForm({
  dialogRef,
  agent,
  shown,
  saving,
  setSaving,
}: {
  dialogRef: DialogRef
  agent: Agent
  shown: CurrentSettings
  saving: boolean
  setSaving: (saving: boolean) => void
}) {
  const choice = useAgentModelChoice({ ...agent, model: shown.model, effort: shown.effort })
  const model = choice.model.id || undefined
  const { effort } = choice
  const [permissionMode, setPermissionMode] = useState(shown.permissionMode)
  const [skillsDisabled, setSkillsDisabled] = useState(!!agent.skillsDisabled)
  const current = agent.remoteMcpServers ?? []
  const enabled = remoteMcpServers.value?.filter((server) => server.enabled) ?? []
  const servers = [
    ...enabled,
    ...current.filter(({ name }) => !enabled.some((server) => server.name === name)),
  ]
  const [remoteMcpOn, setRemoteMcpOn] = useState(current.length > 0)
  const [chosenNames, setChosenNames] = useState(
    current.length ? current.map(({ name }) => name) : undefined,
  )
  const selectedNames = servers
    .map(({ name }) => name)
    .filter((name) => !chosenNames || chosenNames.includes(name))
  const remoteMcpNames = remoteMcpOn ? selectedNames : []
  const [choosingMcp, setChoosingMcp] = useState(false)
  const [error, setError] = useState('')
  const changed =
    [shown, agent].some(
      (settings) =>
        model !== settings.model ||
        effort !== settings.effort ||
        permissionMode !== settings.permissionMode,
    ) ||
    skillsDisabled !== !!agent.skillsDisabled ||
    remoteMcpNames.length !== current.length ||
    current.some(({ name }) => !remoteMcpNames.includes(name))
  return (
    <>
      <form
        data-covered={String(choosingMcp)}
        onSubmit={async (event) => {
          event.preventDefault()
          if (saving || !changed) return
          setSaving(true)
          const failure = await restartWithSettings(agent.id, {
            model,
            effort,
            permissionMode,
            skillsDisabled,
            remoteMcpNames,
            previous: {
              model: agent.model,
              effort: agent.effort,
              permissionMode: agent.permissionMode,
              skillsDisabled: agent.skillsDisabled,
              remoteMcpServers: agent.remoteMcpServers,
            },
            shown,
          })
          setSaving(false)
          setError(failure)
          if (!failure) dialogRef.current?.close()
        }}
      >
        <strong>設定を変更</strong>
        <div class="dialog-body">
          <ModelSelect choice={choice} saving={saving} />
          <EffortSlider choice={choice} saving={saving} />
          <PermissionPicker
            provider={agent.provider}
            value={permissionMode}
            current={shown.permissionMode}
            disabled={saving}
            onChange={setPermissionMode}
          >
            {!shown.permissionRead && (
              <small>今の権限モードを読み取れないため、前回の起動時の指定を表示しています</small>
            )}
          </PermissionPicker>
          {canDisableSkills(agent.provider) && (
            <ToggleSwitch
              label="スキル"
              on={!skillsDisabled}
              disabled={saving}
              onChange={(on) => setSkillsDisabled(!on)}
            />
          )}
          {remoteMcpError.value && <small>{remoteMcpError.value}</small>}
          {!!servers.length && (
            <RemoteMcpPicker
              on={remoteMcpOn}
              selectedNames={selectedNames}
              disabled={saving}
              onToggle={setRemoteMcpOn}
              onOpen={() => slideMenu(dialogRef.current!, 'submenu', () => setChoosingMcp(true))}
            />
          )}
          <small>
            再起動して同じ会話を続けます。バックグラウンドで動いているコマンドは止まることがあります
          </small>
          {!shown.modelConfirmed && (
            <small>TUI で変えたモデルやエフォートは、ここに出ている内容に戻ります</small>
          )}
        </div>
        {error && <small role="alert">{error}</small>}
        <footer>
          <button type="button" disabled={saving} onClick={() => dialogRef.current?.close()}>
            キャンセル
          </button>
          <button disabled={saving || !changed}>{saving && <Spinner />}再起動して反映</button>
        </footer>
      </form>
      {choosingMcp && (
        <RemoteMcpPickerSubpage
          servers={servers}
          selectedNames={selectedNames}
          onChange={setChosenNames}
          onBack={() => slideMenu(dialogRef.current!, 'parent', () => setChoosingMcp(false))}
        />
      )}
    </>
  )
}
