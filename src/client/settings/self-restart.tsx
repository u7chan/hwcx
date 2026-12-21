import type { SelfRestartSettings } from '../../shared/self-restart'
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
      <span class="settings-label">
        <StrokeIcon path={refreshIconPath} size={18} />
        <span>HWCX の再起動</span>
      </span>
      <span class="settings-link-note" data-failed={String(failed)}>
        {failed ? '再起動に失敗' : settings && triggerLabel(settings)}
      </span>
      <StrokeIcon path="m9 18 6-6-6-6" size={16} />
    </button>
  )
}

function RestartNow({ onRestarted }: { onRestarted: () => void }) {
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
        onClick={async () => {
          if (await restartNow()) onRestarted()
        }}
      >
        {restarting ? <Spinner size={18} /> : <StrokeIcon path={refreshIconPath} size={18} />}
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

export function SelfRestartForm({
  onBack,
  onRestarted,
}: {
  onBack: () => void
  onRestarted: () => void
}) {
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
          HWCX の再起動
        </button>
      </strong>
      <div class="dialog-body">
        <label class="settings-group">
          <span class="settings-label">
            <StrokeIcon path={terminalIconPath} size={18} />
            <span>コマンドの絶対パス</span>
          </span>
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
          <span class="settings-label">
            <StrokeIcon path={folderIconPath} size={18} />
            <span>対象プロジェクト</span>
          </span>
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
          label={
            <span class="settings-label">
              <StrokeIcon path={pullIconPath} size={18} />
              <span>プル成功後に実行</span>
            </span>
          }
          on={afterPull}
          onChange={(on) => editSelfRestartDraft({ afterPull: on })}
        />
        <RestartNow onRestarted={onRestarted} />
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
