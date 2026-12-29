import { useEffect, useRef, useState } from 'hono/jsx'
import type { Agent } from '../../shared/project'
import { DialogFrame, showDialog } from '../dialog'
import { remoteMcpError, remoteMcpServers } from '../settings/remote-mcp-store'
import { agentSettingsDialog, closeAgentSettings } from './agent-settings-store'
import { EffortSlider } from './effort-slider'
import { ModelSelect, useAgentModelChoice } from './model-select'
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
      {state?.open && (
        <AgentSettingsForm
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
  saving,
  setSaving,
}: {
  dialogRef: DialogRef
  agent: Agent
  saving: boolean
  setSaving: (saving: boolean) => void
}) {
  const choice = useAgentModelChoice(agent)
  const model = choice.model.id || undefined
  const { effort } = choice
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
    model !== agent.model ||
    effort !== agent.effort ||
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
            remoteMcpNames,
            previous: {
              model: agent.model,
              effort: agent.effort,
              remoteMcpServers: agent.remoteMcpServers,
            },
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
          <small>TUI で変えたモデルやエフォートは、ここに出ている内容に戻ります</small>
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
