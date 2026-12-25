import { memo } from 'hono/jsx'
import type { RouteEnd } from './graph-routes'
import { labelSize } from './label'
import type { MessageHead } from './parse-sequence'
import { type SequencePlan, frameTitleHeight, selfMessageReach } from './sequence-layout'
import { ArrowHead, CrossHead, TextLines } from './svg-parts'

type Frame = SequencePlan['frames'][number]

function MessageEnd({ head, end }: { head: MessageHead; end: RouteEnd }) {
  if (head === 'none') return <></>
  if (head === 'cross') return <CrossHead end={end} />
  return <ArrowHead end={end} open={head === 'open'} />
}

function MessageArrow({ arrow }: { arrow: SequencePlan['arrows'][number] }) {
  const { message, fromX, toX, y, returnY } = arrow
  const { label, startHead, endHead, dashed } = message
  const size = labelSize(label)
  const towardX = returnY !== undefined || toX < fromX ? -1 : 1
  const outer = fromX + selfMessageReach
  return (
    <>
      <path
        class="mermaid-line"
        data-line={dashed ? 'dotted' : 'solid'}
        d={
          returnY === undefined
            ? `M${fromX} ${y}H${toX}`
            : `M${fromX} ${y}H${outer}V${returnY}H${toX}`
        }
      />
      <MessageEnd
        head={startHead}
        end={{ x: fromX, y, towardX: returnY === undefined ? -towardX : -1, towardY: 0 }}
      />
      <MessageEnd head={endHead} end={{ x: toX, y: returnY ?? y, towardX, towardY: 0 }} />
      {returnY === undefined ? (
        <TextLines lines={label} x={(fromX + toX) / 2} y={y - 4 - size.height / 2} kind="message" />
      ) : (
        <TextLines
          lines={label}
          x={outer + 8}
          y={(y + returnY) / 2}
          anchor="start"
          kind="message"
        />
      )}
    </>
  )
}

function FrameOutline({ frame }: { frame: Frame }) {
  const { x, y, width, height, keyword, dividers } = frame
  return (
    <>
      <rect
        class={keyword === 'rect' ? 'mermaid-group' : 'mermaid-frame'}
        x={x}
        y={y}
        width={width}
        height={height}
        rx={4}
      />
      {dividers.map(({ y: top }) => (
        <path class="mermaid-frame" data-line="dotted" d={`M${x} ${top}H${x + width}`} />
      ))}
    </>
  )
}

function FrameLabels({ frame }: { frame: Frame }) {
  const { x, y, keyword, label, dividers } = frame
  const tabWidth = labelSize([keyword]).width + 20
  const titleHeight = Math.max(frameTitleHeight, labelSize(label).height + 8)
  return (
    <>
      <path class="mermaid-frame mermaid-tab" d={`M${x} ${y}h${tabWidth}v12l-8 8H${x}Z`} />
      <TextLines lines={[keyword]} x={x + tabWidth / 2} y={y + 10} kind="title" />
      <TextLines
        lines={label}
        x={x + tabWidth + 8}
        y={y + titleHeight / 2}
        anchor="start"
        kind="condition"
      />
      {dividers.map(({ y: top, label: condition }) => (
        <TextLines
          lines={condition}
          x={x + 10}
          y={top + 5 + labelSize(condition).height / 2}
          anchor="start"
          kind="condition"
        />
      ))}
    </>
  )
}

export const SequenceDrawing = memo(({ plan }: { plan: SequencePlan }) => {
  const { columns, headerHeight, headerTops, offsetY } = plan
  return (
    <>
      {columns.map(({ x }) => (
        <path
          class="mermaid-lifeline"
          d={`M${x} ${headerTops[0] + headerHeight}V${headerTops[1]}`}
        />
      ))}
      <g transform={`translate(0 ${offsetY})`}>
        {plan.frames.map((frame) => (
          <FrameOutline frame={frame} />
        ))}
        {plan.activations.map((box) => (
          <rect class="mermaid-node mermaid-decision" {...box} />
        ))}
        {plan.frames
          .filter(({ keyword }) => keyword !== 'rect')
          .map((frame) => (
            <FrameLabels frame={frame} />
          ))}
        {plan.arrows.map((arrow) => (
          <MessageArrow arrow={arrow} />
        ))}
        {plan.notes.map(({ label, ...box }) => (
          <>
            <rect class="mermaid-note" {...box} rx={4} />
            <TextLines lines={label} x={box.x + box.width / 2} y={box.y + box.height / 2} />
          </>
        ))}
      </g>
      {headerTops.map((top) =>
        columns.map(({ participant: { label, person }, x, width }) => (
          <>
            <rect
              class="mermaid-node"
              x={x - width / 2}
              y={top}
              width={width}
              height={headerHeight}
              rx={person ? headerHeight / 2 : 4}
            />
            <TextLines lines={label} x={x} y={top + headerHeight / 2} />
          </>
        )),
      )}
    </>
  )
})
