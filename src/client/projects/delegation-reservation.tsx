import { useRef } from 'hono/jsx'
import {
  delegationWaitMinutes,
  type DelegationReservation as Reservation,
  type DelegationTrigger,
} from '../../shared/delegation'
import { publicAgentId } from '../../shared/messaging'
import { DialogFrame, showDialog } from '../dialog'
import { ModeSwitch } from '../mode-switch'
import { agentPage } from './agent-id-link'
import { agentStatuses } from './agent-status-store'
import { providerLabels } from '../../shared/project'
import { DelegationIcon } from './delegation-icon'
import {
  cancelDelegationReservation,
  loadDelegationRequest,
  openedDelegationRequest,
  openedRequestSide,
  retryDelegationReservation,
  selectRequestSide,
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
  if (state === 'sending' || !trigger) return '送信中…'
  if (state === 'newPullRequest') return '新しい PR がなかったため、次の作業の完了を待っています'
  return (state === 'nextTurn' ? nextWorkLabels : triggerLabels)[trigger] + '送信'
}

function ReservedAgentDetails({ agentName, provider, model, effort }: Reservation) {
  return (
    <span class="reserved-agent-details">
      {agentName !== providerLabels[provider] && (
        <span class="reserved-agent-name">{agentName}</span>
      )}
      <span>{reservedModelName(provider, model)}</span>
      {effort && <EffortBadge effort={effort} />}
    </span>
  )
}

function ReservedAgent(reservation: Reservation) {
  return (
    <small class="reserved-agent">
      <ProviderIcon id={reservation.provider} />
      <ReservedAgentDetails {...reservation} />
    </small>
  )
}

function DelegationRequestDialog({
  dialogRef,
}: {
  dialogRef: { current: HTMLDialogElement | null }
}) {
  const request = openedDelegationRequest.value
  const side = openedRequestSide.value
  const reachesSource = !!request && !!(request.sourceInstruction || request.sourceMessage)
  return (
    <DialogFrame dialogRef={dialogRef} className="delegation-request" closesOnOutsideTap>
      {request && (
        <form method="dialog">
          <strong class="request-name">
            <DelegationIcon name={request.icon} size={18} />
            {request.promptName}
          </strong>
          <div class="request-content">
            <div class="request-route">
              <ModeSwitch
                value={side}
                options={[
                  [
                    'source',
                    <>
                      <strong>依頼元</strong>
                      <small>{reachesSource ? '今の会話' : '指示なし'}</small>
                    </>,
                    !reachesSource,
                  ],
                  [
                    'recipient',
                    <>
                      <strong>依頼先</strong>
                      <small>
                        <ReservedAgentDetails {...request} />
                      </small>
                    </>,
                  ],
                ]}
                onChange={selectRequestSide}
              />
              <RouteArrow />
            </div>
            <div class="request-sides" data-side={side}>
              <section inert={side !== 'source'}>
                {request.sourceInstruction && (
                  <div class="request-scroll">
                    <small>今の会話に、あなたの発言として送る指示</small>
                    <p>{request.sourceInstruction}</p>
                  </div>
                )}
                {request.sourceMessage && (
                  <div class="request-message">
                    <small>この会話への伝言</small>
                    <p>{request.sourceMessage}</p>
                  </div>
                )}
              </section>
              <section inert={side !== 'recipient'}>
                <div class="request-scroll">
                  <small>追加するエージェントに送る本文</small>
                  <p>{request.text}</p>
                </div>
                {request.message && (
                  <div class="request-message">
                    <small>依頼先への追加メッセージ</small>
                    <p>{request.message}</p>
                  </div>
                )}
              </section>
            </div>
          </div>
          <footer>
            <button>閉じる</button>
          </footer>
        </form>
      )}
    </DialogFrame>
  )
}

function RouteArrow() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path d="M4 12h16M14 6l6 6-6 6" />
    </svg>
  )
}

export function DelegationReservations() {
  const dialog = useRef<HTMLDialogElement>(null)
  const openRequest = async (reservation: Reservation) => {
    if (!(await loadDelegationRequest(reservation))) return
    showDialog(dialog.current)
    dialog.current
      ?.querySelectorAll('.request-sides section, .request-scroll, .request-message p')
      .forEach((scrollArea) => scrollArea.scrollTo(0, 0))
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
  const { id, promptName, icon, sourceMessagePreview, trigger, state, failure, retryable } =
    reservation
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
        {sourceMessagePreview && (
          <span class="reserved-message">
            <small>この会話への伝言</small>
            <span>{sourceMessagePreview}</span>
          </span>
        )}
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
                {failure ? 'もう一度委譲' : '今すぐ送る'}
              </button>
            )}
          </div>
        )}
      </div>
    </article>
  )
}
