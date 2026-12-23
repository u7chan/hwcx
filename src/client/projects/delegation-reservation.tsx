import {
  delegationWaitMinutes,
  type DelegationReservation as Reservation,
  type DelegationTrigger,
} from '../../shared/delegation'
import { publicAgentId } from '../../shared/messaging'
import { agentPage } from './agent-id-link'
import { agentStatuses } from './agent-status-store'
import { providerLabels } from '../../shared/project'
import { DelegationIcon } from './delegation-icon'
import {
  cancelDelegationReservation,
  retryDelegationReservation,
  updatingReservation,
} from './delegation-reservation-store'
import { DelegationTriggerIcon, triggerLabels } from './delegation-trigger'
import { EffortBadge } from './effort-badge'
import { delegationReservations } from './history-store'
import { reservedModelName } from './models-store'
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
  if (state === 'confirming')
    return `フォルダーの信頼確認などを待っています。追加したエージェントの会話で${delegationWaitMinutes}分以内に済ませると、自動で送ります`
  if (state === 'sending' || !trigger) return '依頼を送信中…'
  if (state === 'newPullRequest') return '新しい PR がなかったため、次の作業の完了を待っています'
  return (state === 'nextTurn' ? nextWorkLabels : triggerLabels)[trigger] + '送信'
}

export function DelegationReservations() {
  return (
    <>
      {delegationReservations.value.map((reservation) => (
        <DelegationReservation key={reservation.id} reservation={reservation} />
      ))}
    </>
  )
}

function DelegationReservation({ reservation }: { reservation: Reservation }) {
  const {
    id,
    promptName,
    icon,
    agentName,
    provider,
    model,
    effort,
    trigger,
    state,
    failure,
    retryable,
  } = reservation
  const recipient = reservation.recipientId
  const status = recipient && agentStatuses.value[recipient]?.state
  const needsAttention = status === 'confirm' || status === 'blocked' || status === 'stopped'
  const href = !failure && recipient && needsAttention && agentPage(publicAgentId(recipient))
  const sending = state === 'sending'
  const confirming = state === 'confirming'
  return (
    <article
      class="message user-message scheduled-message delegation-reservation"
      data-failed={String(!!failure)}
      data-active={sending || confirming || undefined}
    >
      <p>
        <span>
          <DelegationIcon name={icon} size={18} />
          {promptName}
        </span>
        <small>
          <ProviderIcon id={provider} />
          <span class="reserved-agent">
            {agentName !== providerLabels[provider] && (
              <span class="reserved-agent-name">{agentName}</span>
            )}
            <span>{reservedModelName(provider, model)}</span>
            {effort && <EffortBadge effort={effort} />}
          </span>
        </small>
        {href && (
          <a class="recipient-attention" href={href}>
            {status === 'stopped' ? '依頼先が未起動です' : '依頼先で確認が必要です'}
          </a>
        )}
      </p>
      <div class="message-meta">
        <small class="schedule-status">
          {sending || confirming ? (
            <Spinner />
          ) : (
            trigger && <DelegationTriggerIcon trigger={trigger} size={14} />
          )}
          {reservationStatus(reservation)}
        </small>
        {!sending && (
          <div class="reservation-actions">
            <button
              type="button"
              class="schedule-action"
              disabled={updatingReservation.value}
              onClick={() => void cancelDelegationReservation(id)}
            >
              {failure || confirming ? '閉じる' : '取り消す'}
            </button>
            {retryable && (
              <button
                type="button"
                class="schedule-action"
                disabled={updatingReservation.value}
                onClick={() => void retryDelegationReservation(id)}
              >
                もう一度依頼
              </button>
            )}
          </div>
        )}
      </div>
    </article>
  )
}
