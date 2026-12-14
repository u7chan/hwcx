export function ActionIcon({ minus = false }: { minus?: boolean }) {
  return (
    <svg
      width="22"
      height="22"
      viewBox="0 0 24 24"
      stroke="currentColor"
      stroke-width="1.8"
      stroke-linecap="round"
      aria-hidden="true"
    >
      <path d={minus ? 'M5 12h14' : 'M5 12h14M12 5v14'} />
    </svg>
  )
}
