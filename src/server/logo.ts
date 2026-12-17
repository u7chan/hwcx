const colors = new Map([
  ['blocked', '#e5484d'],
  ['done', '#4cc9f0'],
  ['working', '#f5c542'],
])

export function logo(status: string | undefined) {
  const color = colors.get(status ?? '')
  const cross = color ? 'M6 6l7 7-7 7M20 6l-7 7 7 7' : 'M8 8l8 8-8 8M24 8l-8 8 8 8'
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
  <rect width="32" height="32" rx="8" fill="#18212f"/>
  <path d="${cross}" fill="none" stroke="#f2f4f7" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>
  ${color ? `<circle cx="25" cy="25" r="5.5" fill="${color}" stroke="#18212f" stroke-width="2"/>` : ''}
</svg>`
}
