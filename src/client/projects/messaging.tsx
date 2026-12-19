import { approval, notice, decide } from './messaging-store'
import './messaging.css'

export function Messaging() {
  const request = approval.value
  return (
    <div class="messaging">
      {request && (
        <section class="send-approval" key={request.id}>
          <strong>別のプロジェクトへの送信を許可しますか？</strong>
          <span>
            {request.from} → {request.to}
          </span>
          <pre>{request.text}</pre>
          <small>この会話から「{request.project}」への送信は、次回から確認を省略します</small>
          <footer>
            <button onClick={() => void decide(request.id, false)}>拒否</button>
            <button onClick={() => void decide(request.id, true)}>許可して送信</button>
          </footer>
        </section>
      )}
      {notice.value && (
        <div class="send-notice" role="status">
          {notice.value}
        </div>
      )}
    </div>
  )
}
