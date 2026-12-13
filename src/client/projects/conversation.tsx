import type { Agent } from '../../shared/project'
import { conversationMode, setConversationMode } from './projects-store'

export function Conversation({ agent }: { agent: Agent }) {
  const mode = conversationMode.value
  return (
    <section class="conversation">
      <a class="back-to-projects" href="#">
        ← プロジェクト一覧
      </a>
      <header class="conversation-header">
        <h2>{agent.name}</h2>
        <div role="group" aria-label="表示モード">
          {(['GUI', 'TUI'] as const).map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={mode === option ? 'true' : 'false'}
              onClick={() => setConversationMode(option)}
            >
              {option}
            </button>
          ))}
        </div>
      </header>
      <div class="chat" hidden={mode !== 'GUI'}>
        <div class="messages">
          <p>何をお手伝いしましょうか？</p>
        </div>
        <form class="composer" onSubmit={(event) => event.preventDefault()}>
          <textarea rows={2} aria-label="メッセージ" placeholder="メッセージを入力" />
          <button type="reset">送信</button>
        </form>
      </div>
      {mode === 'TUI' && (
        <div class="terminal-preview">
          <strong>›_ Codex CLI</strong>
          <p>gpt-6-luna · medium</p>
          <p>未接続（モック）</p>
        </div>
      )}
    </section>
  )
}
