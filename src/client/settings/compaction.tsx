import { postponedCompactionWindows, standardCompactionWindows } from '../../shared/app-settings'
import { providerLabels } from '../../shared/project'
import { ModeSwitch } from '../mode-switch'
import { ProviderIcon } from '../projects/provider-icons'
import { compactionIconPath } from '../projects/stroke-icon'
import { appSettings, changeAppSettings, compactionLengths } from './app-settings-store'
import { ChoiceRow, SettingsGroup, SettingsLayout, SettingsLink } from './settings-layout'
import { openSettingsPage } from './settings-page-store'

export function CompactionRow() {
  const { standardCompactionWindow, postponedCompactionWindow } = appSettings.value
  return (
    <SettingsLink
      icon={compactionIconPath}
      label="自動圧縮"
      note={`${compactionLengths[standardCompactionWindow]} / ${compactionLengths[postponedCompactionWindow]}`}
      onOpen={() => openSettingsPage('compaction')}
    />
  )
}

export function CompactionPage() {
  const { standardCompactionWindow, postponedCompactionWindow } = appSettings.value
  return (
    <SettingsLayout page="compaction" title="自動圧縮">
      <SettingsGroup
        title={
          <>
            <ProviderIcon id="claude" />
            {providerLabels.claude}
          </>
        }
        note="エージェントごとに選ぶ「標準」と「長め」で、圧縮が始まる目安です。長いほど途中で圧縮されにくくなりますが、利用上限に早く達しやすくなります。起動中のエージェントには、再起動すると反映されます"
      >
        <ChoiceRow label="標準">
          <ModeSwitch
            value={standardCompactionWindow}
            options={standardCompactionWindows.map((window) => [
              window,
              `${compactionLengths[window]}トークン`,
            ])}
            onChange={(window) => changeAppSettings({ standardCompactionWindow: window })}
          />
        </ChoiceRow>
        <ChoiceRow label="長め">
          <ModeSwitch
            value={postponedCompactionWindow}
            options={postponedCompactionWindows.map((window) => [
              window,
              `${compactionLengths[window]}トークン`,
            ])}
            onChange={(window) => changeAppSettings({ postponedCompactionWindow: window })}
          />
        </ChoiceRow>
      </SettingsGroup>
    </SettingsLayout>
  )
}
