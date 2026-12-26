import { VariableSummary } from '../environment/environment-dialog'
import {
  environmentLoadError,
  globalVariables,
  openGlobalVariable,
} from '../environment/environment-store'
import { StrokeIcon, plusIconPath } from '../projects/stroke-icon'
import { SettingsGroup, SettingsLayout } from './settings-layout'

export function EnvironmentPage() {
  return (
    <SettingsLayout page="environment" title="環境変数">
      {environmentLoadError.value && <p role="alert">{environmentLoadError.value}</p>}
      <SettingsGroup note="すべてのプロジェクトで使えます。必要なコマンドにだけ渡し、エージェントのシェルには残しません">
        {globalVariables.value?.map((variable) => (
          <button
            key={variable.id}
            type="button"
            class="settings-row"
            onClick={() => openGlobalVariable(variable)}
          >
            <VariableSummary variable={variable} />
            <StrokeIcon path="m9 18 6-6-6-6" size={16} />
          </button>
        ))}
        <button
          type="button"
          class="settings-row settings-command"
          onClick={() => openGlobalVariable()}
        >
          <StrokeIcon path={plusIconPath} size={18} />
          環境変数を追加
        </button>
      </SettingsGroup>
    </SettingsLayout>
  )
}
