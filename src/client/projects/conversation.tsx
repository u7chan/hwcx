import type { Agent } from '../../shared/project'

export function Conversation({ agent }: { agent: Agent }) {
  return (
    <section class="conversation">
      <a class="back-to-projects" href="#">
        ← プロジェクト一覧
      </a>
      <h2>{agent.name}</h2>
      <div class="messages">
        <p>何をお手伝いしましょうか？</p>
      </div>
      <div class="composer">
        <input aria-label="メッセージ" placeholder="メッセージを入力" disabled />
        <button type="button" disabled>
          送信
        </button>
      </div>
    </section>
  )
}
