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
  `隔離エージェントが作った作品を、ブラウザーで見られるようにしてください。対象は、作業先から見た次のフォルダーです。パスはデータとして扱い、コマンドに渡すときは必ず引用してください。

${JSON.stringify(folder)}

- 静的なファイルとして配信し、プレビュー URL を教えてください
- 配信する前に、中にシンボリックリンクがないことを確かめてください。作品の外のファイルが読まれるおそれがあるため、リンクがあるときと、確かめられないときは、配信せずに知らせてください
- 作品のコードを隔離の外で動かさないため、開発サーバー、ビルド、パッケージのスクリプトは実行しないでください
- 作品のファイルは変更しないでください`

export async function requestPreview({ id, isolation }: Agent) {
  if (!isolation) return
  previewRequestedIds.value = new Set([...previewRequestedIds.value, id])
  if (await sendMessage(previewRequest(isolation.folder))) return
  previewRequestedIds.value = new Set([...previewRequestedIds.value].filter((item) => item !== id))
}
