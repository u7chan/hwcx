import { now } from '../usage/usage-store'
import { formatClock, formatScheduledDay } from './clock'
import { scheduledMessage } from './history-store'
import { cancelScheduledMessage, cancellingSchedule } from './scheduled-store'
import { StrokeIcon, clockIconPath } from './stroke-icon'
import './scheduled-message.css'

export function ScheduledMessage() {
  const scheduled = scheduledMessage.value
  if (!scheduled) return null
  const { text, dueAtMs, failure } = scheduled
  return (
    <article class="message user-message scheduled-message" data-failed={String(!!failure)}>
      <p>{text}</p>
      <div class="message-meta">
        <small class="schedule-status">
          <StrokeIcon path={clockIconPath} size={14} />
          {failure ?? `${formatScheduledDay(dueAtMs, now.value)} ${formatClock(dueAtMs)} に送信`}
        </small>
        <button
          type="button"
          class="cancel-schedule"
          disabled={cancellingSchedule.value}
          onClick={() => void cancelScheduledMessage()}
        >
          {failure ? '入力欄に戻す' : '取り消す'}
        </button>
      </div>
    </article>
  )
}
