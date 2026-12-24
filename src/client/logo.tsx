import { hasWorkingAgent } from './projects/agent-status-store'
import { appTitle } from './settings/app-settings-store'
import './logo.css'

export function Logo({ onClick }: { onClick?: () => void }) {
  const mark = (
    <>
      <svg viewBox="0 0 32 32" aria-hidden="true" data-looking={String(hasWorkingAgent.value)}>
        <rect width="32" height="32" rx="8" fill="#18212f" />
        <rect x="4" y="5" width="19" height="16" rx="5" fill="white" />
        <rect x="8" y="9" width="23" height="21" rx="6" fill="#18212f" />
        <rect x="10" y="11" width="19" height="17" rx="5" fill="#5eead4" />
        <g class="logo-eyes" fill="#18212f">
          <rect x="14.5" y="16" width="3" height="6" rx="1.5" />
          <rect x="21.5" y="16" width="3" height="6" rx="1.5" />
        </g>
      </svg>
      <span>{appTitle.value}</span>
    </>
  )
  return (
    <h1 class="logo">
      {onClick ? (
        <button type="button" onClick={onClick}>
          {mark}
        </button>
      ) : (
        mark
      )}
    </h1>
  )
}
