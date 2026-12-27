import {
  agyStandardCompactionWindows,
  postponedCompactionWindows,
  standardCompactionWindows,
} from '../../shared/app-settings'
import { codexPostponedCompaction, providerLabels } from '../../shared/project'
import { ModeSwitch } from '../mode-switch'
import { ProviderIcon } from '../projects/provider-icons'
import { compactionIconPath } from '../projects/stroke-icon'
import { appSettings, changeAppSettings, compactionLengths } from './app-settings-store'
import { ChoiceRow, SettingsGroup, SettingsLayout, SettingsLink } from './settings-layout'
import { openSettingsPage } from './settings-page-store'

export function CompactionRow() {
  return (
    <SettingsLink
      icon={compactionIconPath}
      label="自動圧縮"
      onOpen={() => openSettingsPage('compaction')}
    />
  )
}

export function CompactionPage() {
  const {
    standardCompactionWindow,
    postponedCompactionWindow,
    agyStandardCompactionWindow,
    agyPostponedCompactionWindow,
  } = appSettings.value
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
      <SettingsGroup
        title={
          <>
            <ProviderIcon id="agy" />
            {providerLabels.agy}
          </>
        }
        note="起動中のエージェントには再起動すると反映されます。モデルが指定した長さに対応していない場合は、モデルの既定値が使われます"
      >
        <ChoiceRow label="標準">
          <ModeSwitch
            value={agyStandardCompactionWindow}
            options={agyStandardCompactionWindows.map((window) => [
              window,
              `${window / 10_000}万トークン`,
            ])}
            onChange={(window) => changeAppSettings({ agyStandardCompactionWindow: window })}
          />
        </ChoiceRow>
        <ChoiceRow label="長め">
          <ModeSwitch
            value={agyPostponedCompactionWindow}
            options={postponedCompactionWindows.map((window) => [
              window,
              `${window / 10_000}万トークン`,
            ])}
            onChange={(window) => changeAppSettings({ agyPostponedCompactionWindow: window })}
          />
        </ChoiceRow>
      </SettingsGroup>
      <SettingsGroup
        title={
          <>
            <ProviderIcon id="codex" />
            {providerLabels.codex}
          </>
        }
        note="「長め」ではコンテキストを広げるため、利用上限に早く達する場合があります。モデルによっては目安より早く圧縮されます"
      >
        <ChoiceRow label="標準">Codex の設定に従う</ChoiceRow>
        <ChoiceRow label="長め">
          約{codexPostponedCompaction.threshold / 10_000}万トークン
        </ChoiceRow>
      </SettingsGroup>
    </SettingsLayout>
  )
}
