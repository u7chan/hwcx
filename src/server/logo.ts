const colors = new Map([
  ['blocked', '#e5484d'],
  ['done', '#4cc9f0'],
  ['working', '#f5c542'],
])

export function logo(status: string | undefined) {
  const color = colors.get(status ?? '')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
  <rect width="32" height="32" rx="8" fill="#18212f"/>
  <g fill="#f2f4f7">
    <rect x="4" y="4" width="10" height="10" rx="3"/>
    ${color ? `<circle cx="23" cy="9" r="5.5" fill="${color}"/>` : '<rect x="18" y="4" width="10" height="10" rx="3"/>'}
    <rect x="4" y="18" width="10" height="10" rx="3"/>
  </g>
  <path d="M19 19l8 8m0-8-8 8" stroke="#5eead4" stroke-width="4" stroke-linecap="round"/>
</svg>`
}
