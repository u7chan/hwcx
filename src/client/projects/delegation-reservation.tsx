import type {
  DelegationReservation as Reservation,
  DelegationTrigger,
} from '../../shared/delegation'
import { DelegationIcon } from './delegation-icon'
import { cancelDelegationReservation, cancellingReservation } from './delegation-reservation-store'
import { DelegationTriggerIcon, triggerLabels } from './delegation-trigger'
import { delegationReservation } from './history-store'
import { ProviderIcon } from './provider-icons'
import { Spinner } from './status-icon'
import './scheduled-message.css'
import './delegation-reservation.css'

const nextWorkLabels: Record<DelegationTrigger, string> = {
  pullRequest: '次の作業で PR ができたら',
  completed: '次の作業が完了したら',
}

function reservationStatus({ state, trigger, failure }: Reservation) {
  if (failure) return failure
  if (state === 'sending') return 'エージェントを追加して送信中…'
  if (state === 'newPullRequest') return '新しい PR がなかったため、次の作業の完了を待っています'
  return (state === 'nextTurn' ? nextWorkLabels : triggerLabels)[trigger] + '送信'
}

export function DelegationReservation() {
  const reservation = delegationReservation.value
  if (!reservation) return null
  const { promptName, icon, agentName, provider, trigger, state, failure } = reservation
  const sending = state === 'sending'
  return (
    <article
      class="message user-message scheduled-message delegation-reservation"
      data-failed={String(!!failure)}
    >
      <p>
        <span>
          <DelegationIcon name={icon} size={18} />
          {promptName}
        </span>
        <small>
          <ProviderIcon id={provider} />
          {agentName}
        </small>
      </p>
      <div class="message-meta">
        <small class="schedule-status">
          {sending ? <Spinner /> : <DelegationTriggerIcon trigger={trigger} size={14} />}
          {reservationStatus(reservation)}
        </small>
        {!sending && (
          <button
            type="button"
            class="cancel-schedule"
            disabled={cancellingReservation.value}
            onClick={() => void cancelDelegationReservation()}
          >
            {failure ? '閉じる' : '取り消す'}
          </button>
        )}
      </div>
    </article>
  )
}
