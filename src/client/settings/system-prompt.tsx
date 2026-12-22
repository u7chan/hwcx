import { maxSystemPromptLength } from '../../shared/system-prompt'
import { CopyButton } from '../projects/copy-button'
import { Spinner } from '../projects/status-icon'
import { StrokeIcon, systemPromptIconPath } from '../projects/stroke-icon'
import {
  editSystemPromptDraft,
  saveSystemPromptDraft,
  savingSystemPrompt,
  systemPrompt,
  systemPromptDraft,
  systemPromptError,
} from './system-prompt-store'

export function SystemPromptRow({ onOpen }: { onOpen: () => void }) {
  const text = systemPrompt.value
  return (
    <button type="button" class="settings-link" disabled={text === null} onClick={onOpen}>
      <span class="settings-label">
        <StrokeIcon path={systemPromptIconPath} size={18} />
        <span>システムプロンプト</span>
      </span>
      <span class="settings-link-note">{text !== null && (text ? '設定済み' : '未設定')}</span>
      <StrokeIcon path="m9 18 6-6-6-6" size={16} />
    </button>
  )
}

export function SystemPromptForm({ onBack }: { onBack: () => void }) {
  const text = systemPromptDraft.value
  const error = systemPromptError.value
  const saving = savingSystemPrompt.value
  return (
    <form
      class="dialog-subpage system-prompt-subpage"
      onSubmit={async (event) => {
        event.preventDefault()
        if (!saving && (await saveSystemPromptDraft())) onBack()
      }}
    >
      <strong class="copyable-header">
        <button type="button" class="dialog-back" disabled={saving} onClick={onBack}>
          <StrokeIcon path="m15 18-6-6 6-6" />
          システムプロンプト
        </button>
        {text && <CopyButton text={text} />}
      </strong>
      <div class="dialog-body">
        <span>すべてのエージェントに共通の指示を追加します</span>
        <textarea
          value={text}
          disabled={saving}
          maxLength={maxSystemPromptLength}
          placeholder="例: 返答は日本語で、結論から書く"
          onInput={(event) => editSystemPromptDraft((event.target as HTMLTextAreaElement).value)}
        />
        <span class="system-prompt-length">
          {text.length.toLocaleString()} / {maxSystemPromptLength.toLocaleString()}
        </span>
        <ul>
          <li>Claude Code と Codex は、再起動後の新しい会話から反映されます</li>
          <li>Antigravity は、次の発言から反映されます</li>
          <li>鍵や個人情報は書かないでください</li>
        </ul>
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
