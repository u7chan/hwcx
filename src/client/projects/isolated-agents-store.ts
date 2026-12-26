import { computed, signal } from 'hono/jsx/signal'
import type { Agent } from '../../shared/project'
import {
  blocked,
  conversationIdle,
  historyState,
  sendMessage,
  sending,
  working,
} from './history-store'

export const previewRequestedIds = signal<ReadonlySet<string>>(new Set())

export const canRequestPreview = computed(
  () =>
    Array.isArray(historyState.value) &&
    !sending.value &&
    !blocked.value &&
    (working.value || conversationIdle.value),
)

const previewRequest = (folder: string) =>
  `隔離エージェントが \`${folder}\` に作った作品を、ブラウザーで見られるようにしてください。

- \`${folder}\` を静的なファイルとして配信し、プレビュー URL を教えてください
- 先に \`find ${folder} -type l\` でシンボリックリンクがないか確かめてください。あれば、作品の外のファイルが読まれるおそれがあるため、配信せずに知らせてください
- 作品のコードを隔離の外で動かさないため、開発サーバー、ビルド、パッケージのスクリプトは実行しないでください
- 作品のファイルは変更しないでください`

export async function requestPreview({ id, isolation }: Agent) {
  if (!isolation) return
  previewRequestedIds.value = new Set([...previewRequestedIds.value, id])
  if (await sendMessage(previewRequest(isolation.folder))) return
  previewRequestedIds.value = new Set([...previewRequestedIds.value].filter((item) => item !== id))
}
