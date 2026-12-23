import './effort-badge.css'

export function EffortBadge({ effort }: { effort: string }) {
  return (
    <span class="effort" data-effort={effort.toLowerCase()}>
      {effort}
    </span>
  )
}
