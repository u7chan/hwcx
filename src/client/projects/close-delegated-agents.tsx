import { useState } from 'hono/jsx'
import type { Agent } from '../../shared/project'
import { DialogFrame } from '../dialog'
import { agentDisplayName, agentStatuses, keepStatusesWhileClosing } from './agent-status-store'
import { formatFinishedTime } from './clock'
import { dissolveAgents } from './dissolve-agents'
import { closeDelegatedAgents } from './projects-store'
import { ProviderIcon } from './provider-icons'
import { Spinner } from './status-icon'

const closableStates = new Set(['idle', 'done', 'stopped'])

export function isClosableTogether({ id }: Agent) {
  const status = agentStatuses.value[id]
  return !!status?.state && closableStates.has(status.state) && !status.waitingTrigger
}

export function CloseDelegatedAgents({
  dialogRef,
  projectId,
  delegatedAgents,
  closingIds,
}: {
  dialogRef: { current: HTMLDialogElement | null }
  projectId: string
  delegatedAgents: Agent[]
  closingIds: string[]
}) {
  const [saving, setSaving] = useState(false)
  const closingAgents = delegatedAgents.filter(({ id }) => closingIds.includes(id))
  const keptCount = delegatedAgents.length - closingAgents.length

  return (
    <DialogFrame dialogRef={dialogRef} preventCancel={saving}>
      <form
        onSubmit={async (event) => {
          event.preventDefault()
          if (saving) return
          setSaving(true)
          const ids = closingAgents.map(({ id }) => id)
          await keepStatusesWhileClosing(ids, () =>
            closeDelegatedAgents(projectId, ids, (closedIds) => {
              dialogRef.current?.close()
              return dissolveAgents(closedIds)
            }),
          )
          setSaving(false)
        }}
      >
        <strong>委譲先をまとめて終了</strong>
        <div class="dialog-body">
          <span>{closingAgents.length}つのエージェントを終了しますか？</span>
          <div class="closing-agents">
            {closingAgents.map((agent) => {
              const sinceMs = agentStatuses.value[agent.id]?.sinceMs
              return (
                <div key={agent.id}>
                  <ProviderIcon id={agent.provider} />
                  <span>{agentDisplayName(agent)}</span>
                  {sinceMs && <small>{formatFinishedTime(sinceMs)}</small>}
                </div>
              )
            })}
          </div>
          <small>端末を終了し、一覧から削除します</small>
          {closingAgents.some(({ isolation }) => isolation) && (
            <small>
              隔離エージェントは、隔離環境と会話も削除します。編集したフォルダーは残ります
            </small>
          )}
          {keptCount > 0 && <small>作業中や入力待ちなどの{keptCount}つは残します</small>}
        </div>
        <footer>
          <button type="button" disabled={saving} onClick={() => dialogRef.current?.close()}>
            キャンセル
          </button>
          <button class="danger" disabled={saving || !closingAgents.length}>
            {saving && <Spinner />}
            終了
          </button>
        </footer>
      </form>
    </DialogFrame>
  )
}
