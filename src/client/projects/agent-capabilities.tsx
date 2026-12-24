import { computed } from 'hono/jsx/signal'
import type { Capabilities } from '../../shared/capabilities'
import { shownCapabilities } from './capabilities-store'
import { Spinner } from './status-icon'
import { StrokeIcon } from './stroke-icon'

export type CapabilityKind = keyof Capabilities

const capabilityLabels: Record<CapabilityKind, string> = { skills: 'スキル', mcpServers: 'MCP' }
const capabilityKinds = Object.keys(capabilityLabels) as CapabilityKind[]
const unavailableLabels = { unrecorded: '会話の開始後に表示', failed: '取得できません' }

function capabilitiesOf(agentId: string) {
  return computed(() => {
    const shown = shownCapabilities.value
    return shown?.agentId === agentId ? shown.state : 'loading'
  }).value
}

export function CapabilityRows({
  agentId,
  onOpen,
}: {
  agentId: string
  onOpen: (kind: CapabilityKind) => void
}) {
  const state = capabilitiesOf(agentId)
  return (
    <>
      {capabilityKinds.map((kind) => {
        const count = typeof state === 'object' ? state[kind].length : 0
        return (
          <button
            key={kind}
            type="button"
            class="picker-row"
            disabled={!count}
            onClick={() => onOpen(kind)}
          >
            <span class="picker-label">{capabilityLabels[kind]}</span>
            <span class="picker-selection">
              {state === 'loading' ? (
                <Spinner />
              ) : typeof state === 'string' ? (
                unavailableLabels[state]
              ) : count ? (
                `${count}件`
              ) : (
                'なし'
              )}
            </span>
            {count > 0 && <StrokeIcon path="m9 18 6-6-6-6" size={20} />}
          </button>
        )
      })}
    </>
  )
}

export function CapabilitySubpage({
  agentId,
  kind,
  onBack,
}: {
  agentId: string
  kind: CapabilityKind
  onBack: () => void
}) {
  const state = capabilitiesOf(agentId)
  return (
    <form class="dialog-subpage">
      <strong>
        <button type="button" class="dialog-back" onClick={onBack}>
          <StrokeIcon path="m15 18-6-6 6-6" />
          {capabilityLabels[kind]}
        </button>
      </strong>
      <ul class="dialog-body capability-names">
        {typeof state === 'object' && state[kind].map((name) => <li key={name}>{name}</li>)}
      </ul>
    </form>
  )
}
