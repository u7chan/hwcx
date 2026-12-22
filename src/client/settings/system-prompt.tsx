import { maxSystemPromptLength } from '../../shared/system-prompt'
import { CopyButton } from '../projects/copy-button'
import { InfoHint } from '../projects/info-hint'
import { StrokeIcon, infoIconPath } from '../projects/stroke-icon'
import { ToggleSwitch } from '../toggle-switch'
import { SaveButton, SettingsLayout } from './settings-layout'
import {
  editSystemPrompt,
  hasUnsavedSystemPrompt,
  saveSystemPrompt,
  savingSystemPrompt,
  systemPrompt,
  systemPromptDraft,
  systemPromptEnvironment,
  systemPromptError,
} from './system-prompt-store'

export function SystemPromptPage() {
  const { text, includeEnvironment } = systemPromptDraft.value
  const environment = systemPromptEnvironment.value
  const error = systemPromptError.value
  const saving = savingSystemPrompt.value
  return (
    <SettingsLayout
      page="system-prompt"
      title="システムプロンプト"
      busy={saving}
      action={
        <>
          {text && <CopyButton text={text} />}
          <SaveButton
            saving={saving}
            unsaved={hasUnsavedSystemPrompt.value}
            onSave={saveSystemPrompt}
          />
        </>
      }
    >
      <div class="system-prompt">
        {error && <small role="alert">{error}</small>}
        <span>すべてのエージェントに共通の指示を追加します</span>
        <textarea
          value={text}
          disabled={saving || systemPrompt.value === null}
          maxLength={maxSystemPromptLength}
          placeholder="例: 返答は日本語で、結論から書く"
          onInput={(event) =>
            editSystemPrompt({ text: (event.target as HTMLTextAreaElement).value })
          }
        />
        <span class="system-prompt-length">
          {text.length.toLocaleString()} / {maxSystemPromptLength.toLocaleString()}
        </span>
        {environment && (
          <div class="settings-card">
            <div class="settings-row system-prompt-environment">
              <InfoHint details={() => <span>{environment}</span>}>
                {() => <StrokeIcon path={infoIconPath} size={18} />}
              </InfoHint>
              <ToggleSwitch
                label="実行環境の情報を追加"
                on={includeEnvironment}
                disabled={saving}
                onChange={(on) => editSystemPrompt({ includeEnvironment: on })}
              />
            </div>
          </div>
        )}
        <ul>
          <li>起動中のエージェントには、再起動後の新しい会話から反映されます</li>
          <li>鍵や個人情報は書かないでください</li>
        </ul>
      </div>
    </SettingsLayout>
  )
}
