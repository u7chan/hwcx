import { projectsState } from '../projects/projects-store'
import { Spinner } from '../projects/status-icon'
import {
  StrokeIcon,
  folderIconPath,
  pullIconPath,
  refreshIconPath,
  terminalIconPath,
} from '../projects/stroke-icon'
import { SelectBox } from '../select-box'
import { ToggleSwitch } from '../toggle-switch'
import {
  editSelfRestart,
  hasUnsavedSelfRestart,
  restartNow,
  saveSelfRestart,
  savingSelfRestart,
  selfRestartDraft,
  selfRestartDraftError,
  selfRestartFailure,
  selfRestarting,
  selfRestartSettings,
} from './self-restart-store'
import { SaveButton, SettingsGroup, SettingsLabel, SettingsLayout } from './settings-layout'
import { leaveSettingsPage, settingsPage } from './settings-page-store'

export function SelfRestartFailure() {
  const failure = selfRestartFailure.value
  if (!failure) return null
  return (
    <div class="self-restart-failure" role="alert">
      {failure.message}
      {failure.errorTail && <pre class="command-output">{failure.errorTail}</pre>}
    </div>
  )
}

export function RestartButton() {
  const restarting = selfRestarting.value
  return (
    <button
      type="button"
      disabled={restarting || !selfRestartSettings.value?.command}
      onClick={async () => {
        if ((await restartNow()) && settingsPage.value === 'top') leaveSettingsPage()
      }}
    >
      {restarting ? <Spinner size={18} /> : <StrokeIcon path={refreshIconPath} size={18} />}
      {restarting ? '再起動中' : '再起動'}
    </button>
  )
}

export function SelfRestartPage() {
  const { command, projectId, afterPull } = selfRestartDraft.value
  const error = selfRestartDraftError.value
  const saving = savingSelfRestart.value
  const projects = projectsState.value.status === 'ready' ? projectsState.value.projects : []

  return (
    <SettingsLayout
      page="restart"
      title="再起動の設定"
      busy={saving}
      action={
        <SaveButton
          saving={saving}
          unsaved={hasUnsavedSelfRestart.value}
          onSave={saveSelfRestart}
        />
      }
    >
      {error && <small role="alert">{error}</small>}
      {selfRestartSettings.value && (
        <SettingsGroup>
          <label class="settings-row settings-field">
            <SettingsLabel icon={terminalIconPath}>コマンドの絶対パス</SettingsLabel>
            <input
              value={command}
              disabled={saving}
              autoCapitalize="none"
              autoComplete="off"
              spellcheck={false}
              placeholder="/usr/local/bin/restart-hwcx"
              onInput={(event) =>
                editSelfRestart({ command: (event.target as HTMLInputElement).value })
              }
            />
          </label>
          <label class="settings-row settings-field">
            <SettingsLabel icon={folderIconPath}>対象プロジェクト</SettingsLabel>
            <SelectBox>
              <select
                value={projectId}
                disabled={saving}
                onChange={(event) =>
                  editSelfRestart({ projectId: (event.target as HTMLSelectElement).value })
                }
              >
                <option value="">選択してください</option>
                {projects.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </SelectBox>
          </label>
          <ToggleSwitch
            label={<SettingsLabel icon={pullIconPath}>プル後に自動で再起動</SettingsLabel>}
            on={afterPull}
            disabled={saving}
            onChange={(on) => editSelfRestart({ afterPull: on })}
          />
        </SettingsGroup>
      )}
    </SettingsLayout>
  )
}
