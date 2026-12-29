export async function dissolveAgents(ids: string[]) {
  if (!matchMedia('(prefers-reduced-motion: no-preference)').matches) return
  const rows = ids.flatMap(
    (id) =>
      document.querySelector<HTMLElement>(`.agents li[data-drag-id="${CSS.escape(id)}"]`) ?? [],
  )
  const band = rows[0]?.closest<HTMLElement>('.active-band')
  if (band?.querySelectorAll('.agents li').length === rows.length) return dissolve(band)
  const removed = rows.map((row) => {
    const delegated = [...row.querySelectorAll<HTMLElement>('li')]
    return delegated.every((item) => rows.includes(item))
      ? row
      : row.querySelector<HTMLElement>('.agent-row')!
  })
  const outermost = removed.filter(
    (item) => !removed.some((other) => other !== item && other.contains(item)),
  )
  await Promise.all(outermost.map(dissolve))
}

async function dissolve(target: HTMLElement) {
  target.inert = true
  target.style.setProperty('--dissolve-height', `${target.offsetHeight}px`)
  target.classList.add('dissolving')
  const animation = target
    .getAnimations()
    .find((item) => item instanceof CSSAnimation && item.animationName === 'agent-collapse')
  await animation?.finished.catch(() => {})
}
