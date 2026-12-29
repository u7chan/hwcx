import type { Child } from 'hono/jsx'
import {
  permissionLabels,
  permissionModes,
  type PermissionMode,
  type Provider,
} from '../../shared/project'
import { ModeSwitch } from '../mode-switch'
import './permission-picker.css'

const weakestFirst: PermissionMode[] = ['plan', 'read-only', 'ask', 'edits', 'auto', 'bypass']

const permissionHints: Record<Provider, Partial<Record<PermissionMode, string>>> = {
  codex: {
    'read-only': 'ファイルの変更には確認が必要です',
    ask: '必要なときに確認しながら進めます',
    bypass: 'サンドボックスと確認を無効にします',
  },
  claude: {
    ask: '編集やコマンドの前に確認します',
    auto: '確認を減らし、危険な操作は自動で止めます',
    bypass: 'ツールの使用確認を省略します',
  },
  agy: {
    edits: 'ファイルの編集は確認せずに進めます',
    bypass: 'ツールの使用確認を省略します',
  },
}

export function PermissionPicker({
  provider,
  value,
  current = value,
  disabled,
  onChange,
  children,
}: {
  provider: Provider
  value: PermissionMode | undefined
  current?: PermissionMode
  disabled: boolean
  onChange: (mode: PermissionMode) => void
  children?: Child
}) {
  const offered: readonly PermissionMode[] = permissionModes[provider]
  const modes = weakestFirst.filter((mode) => offered.includes(mode) || mode === current)
  const hint = value && permissionHints[provider][value]
  return (
    <div class="permission-picker" data-permission-mode={value}>
      <span>権限モード{!value && ' 未指定'}</span>
      <ModeSwitch
        value={value ?? ''}
        options={modes.map((mode) => [mode, permissionLabels[mode]])}
        disabled={disabled}
        onChange={(mode) => mode && onChange(mode)}
      />
      {hint && <small class="permission-hint">{hint}</small>}
      {children}
    </div>
  )
}
