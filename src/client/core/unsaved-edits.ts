import { showMessage } from '../dialog-store'
import { hasUnsavedVariable } from '../environment/environment-store'
import { hasUnsavedEnvFile } from '../projects/env-file-store'
import { hasUnsavedFavoritePrompt } from '../projects/favorite-prompts-store'
import { hasUnsavedDelegationPrompt } from '../settings/delegation-prompts-store'
import { hasUnsavedCallback, hasUnsavedToken } from '../settings/isolation-store'
import { hasUnsavedRemoteMcp } from '../settings/remote-mcp-store'
import { hasUnsavedSelfRestart } from '../settings/self-restart-store'
import { hasUnsavedSystemPrompt } from '../settings/system-prompt-store'
import { holdReloadWhen } from './revision-store'

function unsavedEdits() {
  return [
    hasUnsavedSystemPrompt.value && 'システムプロンプト',
    hasUnsavedDelegationPrompt.value && '依頼テンプレート',
    hasUnsavedSelfRestart.value && '再起動の設定',
    hasUnsavedVariable.value && '環境変数',
    hasUnsavedFavoritePrompt.value && 'お気に入りのプロンプト',
    hasUnsavedEnvFile() && '.env ファイル',
    hasUnsavedRemoteMcp.value && '追加する動的 MCP',
    hasUnsavedToken.value && '長期トークン',
    hasUnsavedCallback.value && 'ChatGPT ログインの URL',
  ].filter((name) => name !== false)
}

holdReloadWhen(() => unsavedEdits().length > 0)

export function reloadAfterConfirmation() {
  const edits = unsavedEdits()
  if (!edits.length) return location.reload()
  showMessage(
    '編集を破棄して再読み込みしますか？',
    {
      description: '次の編集はまだ保存されていません',
      label: '破棄して再読み込み',
      onConfirm: () => location.reload(),
    },
    edits,
  )
}
