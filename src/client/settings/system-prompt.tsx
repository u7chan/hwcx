import { maxSystemPromptLength } from '../../shared/system-prompt'
import { CopyButton } from '../projects/copy-button'
import { SaveButton, SettingsLayout } from './settings-layout'
import {
  editSystemPrompt,
  hasUnsavedSystemPrompt,
  saveSystemPrompt,
  savingSystemPrompt,
  systemPrompt,
  systemPromptDraft,
  systemPromptError,
} from './system-prompt-store'

export function SystemPromptPage() {
  const text = systemPromptDraft.value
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
          onInput={(event) => editSystemPrompt((event.target as HTMLTextAreaElement).value)}
        />
        <span class="system-prompt-length">
          {text.length.toLocaleString()} / {maxSystemPromptLength.toLocaleString()}
        </span>
        <ul>
          <li>起動中のエージェントには、再起動後の新しい会話から反映されます</li>
          <li>鍵や個人情報は書かないでください</li>
        </ul>
      </div>
    </SettingsLayout>
  )
}
