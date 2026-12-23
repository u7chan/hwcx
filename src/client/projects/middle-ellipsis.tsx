import { useEffect, useRef, useState } from 'hono/jsx'

const ellipsis = '…'

function fittingText(code: HTMLElement, head: string, tail: string) {
  const fullText = code.firstElementChild?.firstChild
  if (!(fullText instanceof Text)) return head + tail
  const range = document.createRange()
  function widthBetween(start: number, end: number) {
    range.setStart(fullText!, start)
    range.setEnd(fullText!, end)
    return range.getBoundingClientRect().width
  }
  const available = code.getBoundingClientRect().width
  const fullLength = head.length + tail.length
  if (widthBetween(0, fullLength) <= available + 0.5) return head + tail
  const style = getComputedStyle(code)
  const canvas = document.createElement('canvas').getContext('2d')!
  canvas.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
  const textRoom = available - canvas.measureText(ellipsis).width
  let tailStart = head.length
  for (const char of tail) {
    if (widthBetween(tailStart, fullLength) <= textRoom) break
    tailStart += char.length
  }
  const headRoom = textRoom - widthBetween(tailStart, fullLength)
  const headEnds = [0]
  for (const char of head) headEnds.push(headEnds.at(-1)! + char.length)
  let kept = headEnds.length - 1
  while (kept > 0 && widthBetween(0, headEnds[kept]!) > headRoom) kept--
  return head.slice(0, headEnds[kept]) + ellipsis + tail.slice(tailStart - head.length)
}

export function MiddleEllipsis({
  head,
  tail,
  class: className,
}: {
  head: string
  tail: string
  class?: string
}) {
  const root = useRef<HTMLElement>(null)
  const [shown, setShown] = useState(head + tail)
  useEffect(() => {
    const code = root.current
    if (!code?.firstElementChild) return
    const observer = new ResizeObserver(() => setShown(fittingText(code, head, tail)))
    observer.observe(code)
    observer.observe(code.firstElementChild)
    return () => observer.disconnect()
  }, [head, tail])
  return (
    <code class={className ? 'middle-ellipsis ' + className : 'middle-ellipsis'} ref={root}>
      <span>{head + tail}</span>
      <span>{shown}</span>
    </code>
  )
}
