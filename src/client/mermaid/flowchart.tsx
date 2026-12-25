import { memo } from 'hono/jsx'
import type { Box, Size } from './graph'
import { layoutGraph } from './graph-layout'
import type { RouteEnd } from './graph-routes'
import { labelSize } from './label'
import type { FlowNode, Flowchart, Head } from './parse-flowchart'
import { ArrowHead, CrossHead, RingHead, TextLines } from './svg-parts'

const capHeight = 7
const slant = 14

function nodeSize({ label, shape }: FlowNode): Size {
  const text = labelSize(label)
  const width = text.width + 28
  const height = text.height + 20
  switch (shape) {
    case 'circle': {
      const diameter = Math.hypot(text.width, text.height) + 14
      return { width: diameter, height: diameter }
    }
    case 'diamond': {
      const tall = text.height + 42
      return { width: text.width / (1 - (text.height - 6) / tall) + 8, height: tall }
    }
    case 'cylinder':
      return { width, height: height + capHeight * 2 }
    case 'stadium':
      return { width: text.width + height, height }
    case 'hexagon':
    case 'slanted':
      return { width: width + slant, height }
    case 'subroutine':
      return { width: width + 12, height }
    default:
      return { width, height }
  }
}

export function planFlowchart(chart: Flowchart) {
  const layout = layoutGraph({
    horizontal: chart.horizontal,
    straightEnd: 8,
    nodes: chart.nodes.map((node) => ({
      id: node.id,
      group: node.group,
      outline: node.shape === 'diamond' || node.shape === 'circle' ? node.shape : undefined,
      ...nodeSize(node),
    })),
    edges: chart.edges.map(({ from, to, label }) => {
      const { width, height } = labelSize(label)
      return {
        from,
        to,
        label: label.length ? { width: width + 8, height: height + 4 } : undefined,
      }
    }),
    groups: chart.groups.map(({ id, parent, label }) => ({
      id,
      parent,
      titleWidth: labelSize([label.join(' ')]).width,
    })),
  })
  if (!layout) return
  const { width, height } = layout
  return { kind: 'flowchart' as const, chart, layout, width, height }
}

export type FlowchartPlan = NonNullable<ReturnType<typeof planFlowchart>>

function polygon(points: [number, number][]) {
  return `M${points.map((point) => point.join(' ')).join('L')}Z`
}

function NodeShape({ shape, box }: { shape: FlowNode['shape']; box: Box }) {
  const { x, y, width, height } = box
  const [right, bottom] = [x + width, y + height]
  const [middleX, middleY] = [x + width / 2, y + height / 2]
  switch (shape) {
    case 'circle':
      return <circle class="mermaid-node" cx={middleX} cy={middleY} r={width / 2} />
    case 'diamond':
      return (
        <path
          class="mermaid-node mermaid-decision"
          d={polygon([
            [middleX, y],
            [right, middleY],
            [middleX, bottom],
            [x, middleY],
          ])}
        />
      )
    case 'hexagon':
      return (
        <path
          class="mermaid-node"
          d={polygon([
            [x + slant, y],
            [right - slant, y],
            [right, middleY],
            [right - slant, bottom],
            [x + slant, bottom],
            [x, middleY],
          ])}
        />
      )
    case 'slanted':
      return (
        <path
          class="mermaid-node"
          d={polygon([
            [x + slant, y],
            [right, y],
            [right - slant, bottom],
            [x, bottom],
          ])}
        />
      )
    case 'cylinder': {
      const cap = `${width / 2} ${capHeight}`
      const top = y + capHeight
      return (
        <path
          class="mermaid-node"
          d={`M${x} ${top}A${cap} 0 0 1 ${right} ${top}V${bottom - capHeight}A${cap} 0 0 1 ${x} ${bottom - capHeight}ZM${right} ${top}A${cap} 0 0 1 ${x} ${top}`}
        />
      )
    }
    default: {
      const radius = { stadium: height / 2, round: 14 }[shape as string] ?? 4
      return (
        <>
          <rect class="mermaid-node" x={x} y={y} width={width} height={height} rx={radius} />
          {shape === 'subroutine' && (
            <path class="mermaid-node" d={`M${x + 7} ${y}V${bottom}M${right - 7} ${y}V${bottom}`} />
          )}
        </>
      )
    }
  }
}

function EdgeHead({ head, end }: { head: Head; end: RouteEnd }) {
  if (head === 'arrow') return <ArrowHead end={end} />
  if (head === 'cross') return <CrossHead end={end} />
  if (head === 'circle') return <RingHead end={end} distance={4} />
  return <></>
}

export const FlowchartDrawing = memo(({ plan: { chart, layout } }: { plan: FlowchartPlan }) => (
  <>
    {chart.groups.map(({ id }) => (
      <rect class="mermaid-group" {...layout.groups.get(id)!} rx={8} />
    ))}
    {chart.edges.map(({ line, startHead, endHead, label }, i) => {
      const { path, start, end, label: labelAt } = layout.routes[i]
      return (
        <>
          <path class="mermaid-line" data-line={line} d={path} />
          <EdgeHead head={startHead} end={start} />
          <EdgeHead head={endHead} end={end} />
          {labelAt && <TextLines lines={label} {...labelAt} kind="muted" />}
        </>
      )
    })}
    {chart.groups.map(({ id, label }) => {
      const { x, y } = layout.groups.get(id)!
      return (
        <TextLines lines={[label.join(' ')]} x={x + 14} y={y + 18} anchor="start" kind="group" />
      )
    })}
    {chart.nodes.map(({ id, label, shape }) => {
      const box = layout.nodes.get(id)!
      return (
        <>
          <NodeShape shape={shape} box={box} />
          <TextLines
            lines={label}
            x={box.x + box.width / 2}
            y={box.y + box.height / 2 + (shape === 'cylinder' ? capHeight / 2 : 0)}
          />
        </>
      )
    })}
  </>
))
