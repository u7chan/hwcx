import { showMessage } from '../dialog-store'
import { Spinner } from '../projects/status-icon'
import { trashIconPath } from '../projects/stroke-icon'
import { dockerCache, pruneDockerCache, pruningDockerCache } from './docker-cache-store'
import { SettingsLabel } from './settings-layout'

export function DockerCacheRow() {
  const cache = dockerCache.value
  const pruning = pruningDockerCache.value
  if (!cache) return null
  return (
    <button
      type="button"
      class="settings-row"
      disabled={pruning}
      onClick={() =>
        showMessage('Docker のビルドキャッシュを削除しますか？', {
          description: `${cache.reclaimable} を回収できる見込みです。イメージとボリュームは削除しません。次のビルドは時間がかかります`,
          label: '削除',
          onConfirm: () => void pruneDockerCache(),
        })
      }
    >
      <SettingsLabel icon={trashIconPath}>Docker キャッシュを削除</SettingsLabel>
      <span class="settings-row-note">{pruning ? '削除中' : cache.reclaimable}</span>
      {pruning && <Spinner size={16} />}
    </button>
  )
}
