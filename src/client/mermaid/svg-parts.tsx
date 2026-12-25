import type { RouteEnd } from './graph-routes'
import { lineHeight } from './label'

const baselineShift = 4.7

export function TextLines({
  lines,
  x,
  y,
  anchor = 'middle',
  kind,
}: {
  lines: string[]
  x: number
  y: number
  anchor?: 'start' | 'middle'
  kind?: 'title' | 'group' | 'muted' | 'message' | 'condition'
}) {
  const first = y + baselineShift - ((lines.length - 1) * lineHeight) / 2
  return (
    <text text-anchor={anchor} data-kind={kind}>
      {lines.map((line, i) => (
        <tspan x={x} y={first + i * lineHeight}>
          {line}
        </tspan>
      ))}
    </text>
  )
}

export function along(end: RouteEnd, distance: number, side = 0): [number, number] {
  const { x, y, towardX, towardY } = end
  return [x - towardX * distance - towardY * side, y - towardY * distance + towardX * side]
}

export function ArrowHead({ end, open }: { end: RouteEnd; open?: boolean }) {
  return (
    <path
      class={open ? 'mermaid-line' : 'mermaid-mark'}
      d={`M${along(end, 9, 5)}L${along(end, 0)}L${along(end, 9, -5)}${open ? '' : 'Z'}`}
    />
  )
}

export function CrossHead({ end }: { end: RouteEnd }) {
  return (
    <path
      class="mermaid-line"
      d={`M${along(end, 3, -4)}L${along(end, 11, 4)}M${along(end, 3, 4)}L${along(end, 11, -4)}`}
    />
  )
}

export function RingHead({ end, distance }: { end: RouteEnd; distance: number }) {
  const [cx, cy] = along(end, distance)
  return <circle class="mermaid-line mermaid-ring" cx={cx} cy={cy} r={4} />
}
