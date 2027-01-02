import { gbText } from '../gb-text'
import { folderIconPath } from '../projects/stroke-icon'
import { SettingsLabel } from './settings-layout'
import { tempUsage } from './temp-usage-store'

export function TempUsageRow() {
  const usage = tempUsage.value
  if (!usage) return null
  return (
    <div class="settings-row">
      <SettingsLabel icon={folderIconPath}>一時ファイル</SettingsLabel>
      <span class="settings-row-note">
        使用 {gbText(usage.usedBytes)} / 空き {gbText(usage.freeBytes)}
      </span>
    </div>
  )
}
