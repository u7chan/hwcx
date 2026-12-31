import { showMessage } from '../dialog-store'
import { Spinner } from '../projects/status-icon'
import { refreshIconPath } from '../projects/stroke-icon'
import { restartAllAgents, restartingAllAgents } from './restart-agents-store'
import { SettingsLabel } from './settings-layout'

export function RestartAgentsRow() {
  const restarting = restartingAllAgents.value
  return (
    <button
      type="button"
      class="settings-row"
      disabled={restarting}
      onClick={() =>
        showMessage('すべてのエージェントを再起動しますか？', {
          description:
            '同じ会話を続けます。作業中・入力待ちなどのエージェントは再起動しません。バックグラウンドで動いているコマンドは止まることがあります',
          label: '再起動',
          onConfirm: () => void restartAllAgents(),
        })
      }
    >
      <SettingsLabel icon={refreshIconPath}>すべてのエージェントを再起動</SettingsLabel>
      {restarting && (
        <>
          <span class="settings-row-note">再起動中</span>
          <Spinner size={16} />
        </>
      )}
    </button>
  )
}
