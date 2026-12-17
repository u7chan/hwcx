import { projectsState } from '../projects/projects-store'
import { Spinner } from '../projects/status-icon'
import { SelectBox } from '../select-box'
import { ToggleSwitch } from '../toggle-switch'
import {
  editSelfRestartDraft,
  restartNow,
  saveSelfRestartDraft,
  savingSelfRestart,
  selfRestartDraft,
  selfRestartDraftError,
  selfRestarting,
  selfRestartSettings,
} from './self-restart-store'

export function SelfRestartActions({ onConfigure }: { onConfigure: () => void }) {
  const settings = selfRestartSettings.value
  return (
    <div class="settings-group">
      <span>hwcx の再起動</span>
      <div class="self-restart-actions">
        <button type="button" disabled={!settings} onClick={onConfigure}>
          設定
        </button>
        <button
          type="button"
          disabled={!settings?.command || selfRestarting.value}
          onClick={restartNow}
        >
          {selfRestarting.value && <Spinner />}
          {selfRestarting.value ? '再起動中' : '今すぐ再起動'}
        </button>
      </div>
    </div>
  )
}

export function SelfRestartDialog({
  dialogRef,
}: {
  dialogRef: { current: HTMLDialogElement | null }
}) {
  const { command, projectId, afterPull } = selfRestartDraft.value
  const error = selfRestartDraftError.value
  const saving = savingSelfRestart.value
  const projects = projectsState.value.status === 'ready' ? projectsState.value.projects : []

  return (
    <dialog class="agent-dialog create-agent" ref={dialogRef}>
      <form
        onSubmit={async (event) => {
          event.preventDefault()
          if (!saving && (await saveSelfRestartDraft())) dialogRef.current?.close()
        }}
      >
        <strong>hwcx の再起動</strong>
        <div class="dialog-body">
          <label>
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
          <label>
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
        </div>
        {error && <small role="alert">{error}</small>}
        <footer>
          <button type="button" disabled={saving} onClick={() => dialogRef.current?.close()}>
            キャンセル
          </button>
          <button disabled={saving}>
            {saving && <Spinner />}
            保存
          </button>
        </footer>
      </form>
    </dialog>
  )
}
