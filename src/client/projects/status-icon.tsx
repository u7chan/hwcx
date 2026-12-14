const icons = new Map([
  [
    'working',
    { label: '作業中', color: 'light-dark(#0758bd, #60a5fa)', path: 'M21 12a9 9 0 1 1-9-9' },
  ],
  [
    'blocked',
    {
      label: '入力待ち',
      color: 'light-dark(#c45100, #fb923c)',
      path: 'M5 3h14a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2h-9l-5 4v-4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z M12 7v4m0 3v.1',
    },
  ],
  ['done', { label: '完了', color: 'light-dark(#087448, #4ade80)', path: 'M8 12l3 3 5-6' }],
  ['idle', { label: '待機中', color: 'light-dark(#586779, #94a3b8)', path: 'M12 7v5l3 2' }],
])

export function AttentionIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      stroke-width="1.8"
      stroke-linecap="round"
      aria-hidden="true"
    >
      <circle cx="8" cy="8" r="6.5" />
      <path d="M8 4.5v4m0 3v.1" />
    </svg>
  )
}

export function StatusIcon({
  status,
  decorative,
}: {
  status: string | null
  decorative?: boolean
}) {
  if (!status) return null
  const icon = icons.get(status)
  if (!icon) return null
  return (
    <svg
      role="img"
      aria-hidden={decorative ? 'true' : undefined}
      class={status === 'working' ? 'agent-spinner' : undefined}
      width="21"
      height="21"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      style={{ color: icon.color }}
      stroke-width={status === 'blocked' ? 2.5 : 2.2}
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      {!decorative && <title>{icon.label}</title>}
      {(status === 'done' || status === 'idle') && <circle cx="12" cy="12" r="9" />}
      <path d={icon.path} />
    </svg>
  )
}
