import {
  connectionCheckPrompt,
  delegationIcons,
  maxDelegationNameLength,
  maxDelegationTextLength,
  maxSourceInstructionLength,
} from '../../shared/delegation'
import { DelegationIcon } from '../projects/delegation-icon'
import { pressButtonRow, preventTouchDefaultWhileDragging } from '../projects/drag-sort'
import { ToggleSwitch } from '../toggle-switch'
import { showMessage } from '../dialog-store'
import { StrokeIcon, plusIconPath, refreshIconPath, trashIconPath } from '../projects/stroke-icon'
import {
  delegationPromptDraft,
  delegationPrompts,
  delegationPromptsError,
  editDelegationPrompt,
  hasUnsavedDelegationPrompt,
  isInitialPrompt,
  initialPrompt,
  openDelegationPrompt,
  openedDelegationPrompt,
  removeDelegationPrompt,
  reorderDelegationPrompts,
  restoreInitialPrompt,
  saveDelegationPrompt,
  savingDelegationPrompt,
} from './delegation-prompts-store'
import { McpError } from './mcp'
import { SaveButton, SettingsGroup, SettingsLabel, SettingsLayout } from './settings-layout'
import { leaveSettingsPage, openSettingsPage } from './settings-page-store'

function PromptSummary({ name, text }: { name: string; text: string }) {
  return (
    <span class="prompt-summary">
      <span>{name}</span>
      <small>{text}</small>
    </span>
  )
}

export function DelegationPromptsPage() {
  const error = delegationPromptsError.value
  return (
    <SettingsLayout page="delegation-prompts" title="依頼テンプレート">
      {error && <McpError>{error}</McpError>}
      <SettingsGroup note="会話画面の「＋」にある「エージェントに依頼」で選べます">
        {delegationPrompts.value && (
          <ul class="prompt-list">
            {delegationPrompts.value.map((prompt) => (
              <li key={prompt.id} data-drag-id={prompt.id}>
                <button
                  type="button"
                  class="settings-row"
                  onClick={() => {
                    openDelegationPrompt(prompt)
                    openSettingsPage('delegation-prompts/edit')
                  }}
                  onPointerDown={(event: PointerEvent) =>
                    pressButtonRow(event, reorderDelegationPrompts)
                  }
                  onTouchMove={preventTouchDefaultWhileDragging}
                  onTouchEnd={preventTouchDefaultWhileDragging}
                  onContextMenu={(event: Event) => event.preventDefault()}
                >
                  <DelegationIcon name={prompt.icon} />
                  <PromptSummary name={prompt.name} text={prompt.text} />
                  <StrokeIcon path="m9 18 6-6-6-6" size={16} />
                </button>
              </li>
            ))}
          </ul>
        )}
        <div class="settings-row">
          <DelegationIcon name={connectionCheckPrompt.icon} />
          <PromptSummary name={connectionCheckPrompt.name} text="依頼と回答が届くかを確かめる" />
          <span class="settings-row-note">編集不可</span>
        </div>
        <button
          type="button"
          class="settings-row settings-command"
          disabled={!delegationPrompts.value}
          onClick={() => {
            openDelegationPrompt()
            openSettingsPage('delegation-prompts/edit')
          }}
        >
          <StrokeIcon path={plusIconPath} size={18} />
          依頼を追加
        </button>
      </SettingsGroup>
    </SettingsLayout>
  )
}

export function DelegationPromptPage() {
  const { name, text, sourceInstruction, icon, acceptsMessage } = delegationPromptDraft.value
  const id = openedDelegationPrompt.value?.id
  const saving = savingDelegationPrompt.value
  const error = delegationPromptsError.value
  const filled = !!name.trim() && !!text.trim()
  return (
    <SettingsLayout
      page="delegation-prompts/edit"
      title={id ? '依頼を編集' : '依頼を追加'}
      busy={saving}
      action={
        <SaveButton
          saving={saving}
          unsaved={hasUnsavedDelegationPrompt.value && filled}
          onSave={saveDelegationPrompt}
        />
      }
    >
      <div class="prompt-editor">
        {error && <McpError>{error}</McpError>}
        <label>
          名前
          <input
            value={name}
            disabled={saving}
            maxLength={maxDelegationNameLength}
            autoComplete="off"
            placeholder="例: テストの追加"
            onInput={(event) =>
              editDelegationPrompt({ name: (event.target as HTMLInputElement).value })
            }
          />
        </label>
        <div class="prompt-icons" role="group">
          {delegationIcons.map((preset) => (
            <button
              key={preset}
              type="button"
              aria-pressed={preset === icon ? 'true' : 'false'}
              disabled={saving}
              onClick={() => editDelegationPrompt({ icon: preset })}
            >
              <DelegationIcon name={preset} />
            </button>
          ))}
        </div>
        <label>
          本文
          <textarea
            value={text}
            disabled={saving}
            maxLength={maxDelegationTextLength}
            placeholder="例: この作業先の変更に足りないテストを追加してください"
            onInput={(event) =>
              editDelegationPrompt({ text: (event.target as HTMLTextAreaElement).value })
            }
          />
        </label>
        <p class="settings-note">
          依頼先は今の会話の内容を知りません。必要な前提は本文に書いてください
        </p>
        <label>
          依頼元への指示（任意）
          <textarea
            value={sourceInstruction}
            disabled={saving}
            maxLength={maxSourceInstructionLength}
            placeholder="例: 回答が届いたら、内容を確かめて要点を報告してください"
            onInput={(event) =>
              editDelegationPrompt({
                sourceInstruction: (event.target as HTMLTextAreaElement).value,
              })
            }
          />
        </label>
        <p class="settings-note">依頼と同時に、依頼元の会話へあなたの発言として送ります</p>
        <SettingsGroup note="依頼するときに、任意で一言を足せます">
          <ToggleSwitch
            label={<SettingsLabel>追加メッセージを許可</SettingsLabel>}
            on={acceptsMessage}
            disabled={saving}
            onChange={(on) => editDelegationPrompt({ acceptsMessage: on })}
          />
        </SettingsGroup>
        {initialPrompt.value && (
          <button
            type="button"
            class="prompt-restore"
            disabled={saving || isInitialPrompt.value}
            onClick={restoreInitialPrompt}
          >
            <StrokeIcon path={refreshIconPath} size={18} />
            初期の内容に戻す
          </button>
        )}
        {id && !initialPrompt.value && (
          <button
            type="button"
            class="prompt-remove"
            disabled={saving}
            onClick={() =>
              showMessage(`「${openedDelegationPrompt.value?.name}」を削除しますか？`, {
                description: '本文は元に戻せません',
                label: '削除',
                onConfirm: async () => {
                  if (await removeDelegationPrompt(id)) leaveSettingsPage()
                },
              })
            }
          >
            <StrokeIcon path={trashIconPath} size={18} />
            依頼を削除
          </button>
        )}
      </div>
    </SettingsLayout>
  )
}
