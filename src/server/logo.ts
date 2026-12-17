const colors = new Map([
  ['blocked', '#e5484d'],
  ['done', '#4cc9f0'],
  ['working', '#f5c542'],
])

export function logo(status: string | undefined) {
  const color = colors.get(status ?? '')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
  <rect width="32" height="32" rx="8" fill="#18212f"/>
  <g${color ? ' transform="translate(-1 -1) scale(0.875)"' : ''}>
    <rect x="4" y="5" width="19" height="16" rx="5" fill="white"/>
    <rect x="8" y="9" width="23" height="21" rx="6" fill="#18212f"/>
    <rect x="10" y="11" width="19" height="17" rx="5" fill="#5eead4"/>
    <rect x="14.5" y="16" width="3" height="6" rx="1.5" fill="#18212f"/>
    <rect x="21.5" y="16" width="3" height="6" rx="1.5" fill="#18212f"/>
  </g>
  ${color ? `<circle cx="25" cy="25" r="5.5" fill="${color}" stroke="#18212f" stroke-width="2"/>` : ''}
</svg>`
}
