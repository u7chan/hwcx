import type { SelfRestartSettings } from '../../shared/self-restart'
import { projectsState } from '../projects/projects-store'
import { Spinner } from '../projects/status-icon'
import { StrokeIcon } from '../projects/stroke-icon'
import { SelectBox } from '../select-box'
import { ToggleSwitch } from '../toggle-switch'
import {
  editSelfRestartDraft,
  hasUnsavedSelfRestartDraft,
  restartNow,
  saveSelfRestartDraft,
  savingSelfRestart,
  selfRestartDraft,
  selfRestartDraftError,
  selfRestartFailure,
  selfRestarting,
  selfRestartSettings,
} from './self-restart-store'

function triggerLabel({ command, afterPull }: SelfRestartSettings) {
  if (!command) return '未設定'
  return afterPull ? 'プル後に自動' : '手動のみ'
}

export function SelfRestartRow({ onOpen }: { onOpen: () => void }) {
  const settings = selfRestartSettings.value
  const failed = !!selfRestartFailure.value
  return (
    <button type="button" class="settings-link" disabled={!settings} onClick={onOpen}>
      hwcx の再起動
      <span data-failed={String(failed)}>
        {failed ? '再起動に失敗' : settings && triggerLabel(settings)}
      </span>
      <StrokeIcon path="m9 18 6-6-6-6" size={16} />
    </button>
  )
}

function RestartNow() {
  const failure = selfRestartFailure.value
  const restarting = selfRestarting.value
  return (
    <div class="settings-group">
      <button
        type="button"
        class="restart-now"
        disabled={
          restarting || hasUnsavedSelfRestartDraft.value || !selfRestartSettings.value?.command
        }
        onClick={restartNow}
      >
        {restarting && <Spinner />}
        {restarting ? '再起動中' : '今すぐ再起動'}
      </button>
      {failure && (
        <div class="self-restart-failure" role="alert">
          {failure.message}
          {failure.errorTail && <pre class="command-output">{failure.errorTail}</pre>}
        </div>
      )}
    </div>
  )
}

export function SelfRestartForm({ onBack }: { onBack: () => void }) {
  const { command, projectId, afterPull } = selfRestartDraft.value
  const error = selfRestartDraftError.value
  const saving = savingSelfRestart.value
  const projects = projectsState.value.status === 'ready' ? projectsState.value.projects : []

  return (
    <form
      class="dialog-subpage"
      onSubmit={async (event) => {
        event.preventDefault()
        if (!saving && (await saveSelfRestartDraft())) onBack()
      }}
    >
      <strong>
        <button type="button" class="dialog-back" disabled={saving} onClick={onBack}>
          <StrokeIcon path="m15 18-6-6 6-6" />
          hwcx の再起動
        </button>
      </strong>
      <div class="dialog-body">
        <label class="settings-group">
          コマンドの絶対パス
          <input
            value={command}
            disabled={saving}
            autoCapitalize="none"
            spellcheck={false}
            placeholder="/usr/local/bin/restart-hwcx"
            onInput={(event) =>
              editSelfRestartDraft({ command: (event.target as HTMLInputElement).value })
            }
          />
        </label>
        <label class="settings-group">
          対象プロジェクト
          <SelectBox>
            <select
              value={projectId}
              disabled={saving}
              onChange={(event) =>
                editSelfRestartDraft({ projectId: (event.target as HTMLSelectElement).value })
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
          label="プル成功後に実行"
          on={afterPull}
          onChange={(on) => editSelfRestartDraft({ afterPull: on })}
        />
        <RestartNow />
      </div>
      {error && <small role="alert">{error}</small>}
      <footer>
        <button disabled={saving}>
          {saving && <Spinner />}
          保存
        </button>
      </footer>
    </form>
  )
}
