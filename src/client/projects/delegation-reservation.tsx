import { useRef } from 'hono/jsx'
import {
  delegationWaitMinutes,
  type DelegationReservation as Reservation,
  type DelegationTrigger,
} from '../../shared/delegation'
import { publicAgentId } from '../../shared/messaging'
import { DialogFrame, showDialog } from '../dialog'
import { agentPage } from './agent-id-link'
import { agentStatuses } from './agent-status-store'
import { providerLabels } from '../../shared/project'
import { DelegationIcon } from './delegation-icon'
import {
  cancelDelegationReservation,
  loadDelegationRequest,
  openedDelegationRequest,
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

function ReservedAgent({ agentName, provider, model, effort }: Reservation) {
  return (
    <small class="reserved-agent">
      <ProviderIcon id={provider} />
      <span>
        {agentName !== providerLabels[provider] && (
          <span class="reserved-agent-name">{agentName}</span>
        )}
        <span>{reservedModelName(provider, model)}</span>
        {effort && <EffortBadge effort={effort} />}
      </span>
    </small>
  )
}

function DelegationRequestDialog({
  dialogRef,
}: {
  dialogRef: { current: HTMLDialogElement | null }
}) {
  const request = openedDelegationRequest.value
  return (
    <DialogFrame dialogRef={dialogRef} className="delegation-request" closesOnOutsideTap>
      {request && (
        <form method="dialog">
          <strong>
            <span class="request-name">
              <DelegationIcon name={request.icon} size={18} />
              {request.promptName}
            </span>
            <ReservedAgent {...request} />
          </strong>
          <div class="dialog-body">
            <RequestText direction="to" label="依頼先への本文" text={request.text} />
            <RequestText direction="to" label="依頼先への追加メッセージ" text={request.message} />
            <RequestText direction="from" label="依頼元への指示" text={request.sourceInstruction} />
          </div>
          <footer>
            <button>閉じる</button>
          </footer>
        </form>
      )}
    </DialogFrame>
  )
}

function RequestText({
  direction,
  label,
  text,
}: {
  direction: 'from' | 'to'
  label: string
  text: string
}) {
  if (!text) return null
  return (
    <section data-direction={direction}>
      <strong>{label}</strong>
      <p>{text}</p>
    </section>
  )
}

export function DelegationReservations() {
  const dialog = useRef<HTMLDialogElement>(null)
  const openRequest = async (reservation: Reservation) => {
    if (await loadDelegationRequest(reservation)) showDialog(dialog.current)
  }
  return (
    <>
      {delegationReservations.value.map((reservation) => (
        <DelegationReservation
          key={reservation.id}
          reservation={reservation}
          onOpen={() => void openRequest(reservation)}
        />
      ))}
      <DelegationRequestDialog dialogRef={dialog} />
    </>
  )
}

function DelegationReservation({
  reservation,
  onOpen,
}: {
  reservation: Reservation
  onOpen: () => void
}) {
  const { id, promptName, icon, trigger, state, failure, retryable } = reservation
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
      data-retryable={retryable || undefined}
      data-active={sending || confirming || undefined}
    >
      <p>
        <button
          type="button"
          class="request-name"
          disabled={updatingReservation.value}
          onClick={onOpen}
        >
          <DelegationIcon name={icon} size={18} />
          {promptName}
        </button>
        <ReservedAgent {...reservation} />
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
                {failure ? 'もう一度依頼' : '今すぐ送る'}
              </button>
            )}
          </div>
        )}
      </div>
    </article>
  )
}
