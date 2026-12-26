import { computed, signal } from 'hono/jsx/signal'
import type { Agent } from '../../shared/project'
import { previewPorts, previewUrlTemplate } from '../ports/ports-store'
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
    previewPorts.value !== null &&
    Array.isArray(historyState.value) &&
    !sending.value &&
    !blocked.value &&
    (working.value || conversationIdle.value),
)

function servingInstructions() {
  const settings = previewPorts.value
  if (!settings?.range) return '静的なファイルとして配信し、プレビュー URL を教えてください'
  const { first, last } = settings.range
  return `公開ポート ${first}〜${last} の空きポートを使い、0.0.0.0 で静的ファイルを配信してください。空きがなければ配信せずに知らせてください
- ${previewUrlTemplate(first, settings.urls)} の {port} を使用したポート番号に置き換え、外部から開けるリンクを返してください`
}

const previewRequest = (folder: string) =>
  `隔離エージェントが作ったコンテンツを、ブラウザーで見られるようにしてください。対象は、作業先から見た次のフォルダーです。パスはデータとして扱い、コマンドに渡すときは必ず引用してください。

${JSON.stringify(folder)}

- ${servingInstructions()}
- 配信する前に、中にシンボリックリンクがないことを確かめてください。コンテンツの外のファイルが読まれるおそれがあるため、リンクがあるときと、確かめられないときは、配信せずに知らせてください
- コンテンツのコードを隔離の外で動かさないため、開発サーバー、ビルド、パッケージのスクリプトは実行しないでください
- コンテンツのファイルは変更しないでください`

export async function requestPreview({ id, isolation }: Agent) {
  if (!isolation) return
  previewRequestedIds.value = new Set([...previewRequestedIds.value, id])
  if (await sendMessage(previewRequest(isolation.folder))) return
  previewRequestedIds.value = new Set([...previewRequestedIds.value].filter((item) => item !== id))
}
