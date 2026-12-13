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
      <form class="composer" onSubmit={(event) => event.preventDefault()}>
        <textarea rows={2} aria-label="メッセージ" placeholder="メッセージを入力" />
        <button type="reset">送信</button>
      </form>
    </section>
  )
}
