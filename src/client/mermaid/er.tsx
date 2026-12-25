import { memo } from 'hono/jsx'
import { layoutGraph } from './graph-layout'
import type { RouteEnd } from './graph-routes'
import { labelSize, textWidth } from './label'
import type { Cardinality, Entity, EntityRelations } from './parse-er'
import { RingHead, TextLines, along } from './svg-parts'

const rowHeight = 24
const cellPadding = 10

function entityTable({ label, attributes }: Entity) {
  const title = labelSize(label)
  const columns = [0, 1, 2, 3].map((column) =>
    Math.max(0, ...attributes.map((attribute) => textWidth(attribute[column]))),
  )
  const widths = columns.map((width) => (width ? width + cellPadding * 2 : 0))
  const content = widths.reduce((sum, width) => sum + width, 0)
  const width = Math.max(content, title.width + 28)
  widths[widths.findLastIndex((column) => column > 0)] += width - content
  const titleHeight = title.height + 14
  return {
    width,
    height: titleHeight + attributes.length * rowHeight,
    titleHeight,
    starts: widths.map((_, column) =>
      widths.slice(0, column).reduce((sum, before) => sum + before, 0),
    ),
  }
}

export function planEr(relations: EntityRelations) {
  const tables = new Map(relations.entities.map((entity) => [entity.id, entityTable(entity)]))
  const layout = layoutGraph({
    horizontal: relations.horizontal,
    straightEnd: 22,
    nodes: relations.entities.map(({ id }) => {
      const { width, height } = tables.get(id)!
      return { id, width, height }
    }),
    edges: relations.relations.map(({ from, to, label }) => {
      const { width, height } = labelSize(label)
      return {
        from,
        to,
        label: label.length ? { width: width + 8, height: height + 4 } : undefined,
      }
    }),
    groups: [],
  })
  if (!layout) return
  const { width, height } = layout
  return { kind: 'er' as const, ...relations, tables, layout, width, height }
}

export type ErPlan = NonNullable<ReturnType<typeof planEr>>

function CardinalityMark({ end, optional, many }: Cardinality & { end: RouteEnd }) {
  const bar = (distance: number) => `M${along(end, distance, -6)}L${along(end, distance, 6)}`
  const foot = `M${along(end, 0, -7)}L${along(end, 12)}L${along(end, 0, 7)}`
  return (
    <>
      <path
        class="mermaid-line"
        d={`${many ? foot : bar(6)}${optional ? '' : bar(many ? 15 : 11)}`}
      />
      {optional && <RingHead end={end} distance={many ? 16 : 14} />}
    </>
  )
}

export const ErDrawing = memo(
  ({ plan: { entities, relations, tables, layout } }: { plan: ErPlan }) => (
    <>
      {relations.map(({ dashed, label, fromCardinality, toCardinality }, i) => {
        const { path, start, end, label: labelAt } = layout.routes[i]
        return (
          <>
            <path class="mermaid-line" data-line={dashed ? 'dotted' : 'solid'} d={path} />
            <CardinalityMark end={start} {...fromCardinality} />
            <CardinalityMark end={end} {...toCardinality} />
            {labelAt && <TextLines lines={label} {...labelAt} kind="muted" />}
          </>
        )
      })}
      {entities.map(({ id, label, attributes }) => {
        const { x, y, width, height } = layout.nodes.get(id)!
        const { titleHeight, starts } = tables.get(id)!
        return (
          <>
            <rect class="mermaid-node" x={x} y={y} width={width} height={height} rx={4} />
            <TextLines lines={label} x={x + width / 2} y={y + titleHeight / 2} kind="title" />
            {attributes.map((attribute, row) => {
              const top = y + titleHeight + row * rowHeight
              return (
                <>
                  <path class="mermaid-divider" d={`M${x} ${top}H${x + width}`} />
                  {attribute.map(
                    (text, column) =>
                      text && (
                        <TextLines
                          lines={[text]}
                          x={x + starts[column] + cellPadding}
                          y={top + rowHeight / 2}
                          anchor="start"
                          kind={column === 1 ? undefined : 'muted'}
                        />
                      ),
                  )}
                </>
              )
            })}
          </>
        )
      })}
    </>
  ),
)
