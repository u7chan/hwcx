import type { Box } from './graph'
import { labelSize } from './label'
import type { Message, Participant, Sequence } from './parse-sequence'

type Frame = Box & {
  keyword: string
  label: string[]
  dividers: { y: number; label: string[] }[]
}
type Arrow = {
  message: Message
  fromX: number
  toX: number
  y: number
  returnY?: number
}
type OpenFrame = { frame: Frame; left: number; right: number }

export const selfMessageReach = 30
export const frameTitleHeight = 26
const margin = 12
const columnGap = 20
const frameInset = 10
const activationWidth = 10
const activationShift = 4

function columnCenters({ participants, steps }: Sequence, widths: number[]) {
  const columns = new Map(participants.map(({ id }, i) => [id, i]))
  const distances: { left: number; right: number; distance: number }[] = []
  function require(from: number, to: number, distance: number) {
    const [left, right] = [Math.min(from, to), Math.max(from, to)]
    if (left >= 0 && right < participants.length) distances.push({ left, right, distance })
  }
  for (const step of steps) {
    if (step.kind === 'message') {
      const [from, to] = [columns.get(step.from)!, columns.get(step.to)!]
      const { width } = labelSize(step.label)
      if (from === to) require(from, from + 1, selfMessageReach + width + 24)
      else require(from, to, width + 44)
    }
    if (step.kind === 'note') {
      const [first, last = first] = step.over.map((id) => columns.get(id)!)
      const width = labelSize(step.label).width + 20
      if (step.side === 'right') require(first, first + 1, width + 24)
      else if (step.side === 'left') require(first - 1, first, width + 24)
      else if (first !== last) require(first, last, width - 40)
      else for (const side of [-1, 1]) require(first, first + side, width / 2 + 12)
    }
  }
  const centers: number[] = []
  for (const [column, width] of widths.entries())
    centers.push(
      Math.max(
        column ? centers[column - 1] + (widths[column - 1] + width) / 2 + columnGap : width / 2,
        ...distances
          .filter(({ right }) => right === column)
          .map(({ left, distance }) => centers[left] + distance),
      ),
    )
  return new Map(participants.map(({ id }, i) => [id, centers[i]]))
}

export function planSequence(sequence: Sequence) {
  const { participants, steps } = sequence
  const labels = participants.map(({ label }) => labelSize(label))
  const widths = labels.map(({ width }) => Math.max(width + 28, 72))
  const centers = columnCenters(sequence, widths)
  const headerHeight = Math.max(...labels.map(({ height }) => height)) + 18

  const arrows: Arrow[] = []
  const notes: (Box & { label: string[] })[] = []
  const frames: Frame[] = []
  const activations: Box[] = []
  const openFrames: OpenFrame[] = []
  const active = new Map<string, number[]>(participants.map(({ id }) => [id, []]))
  let cursor = headerHeight + 16
  let latest = cursor
  let left = 0
  let right = Math.max(...participants.map(({ id }, i) => centers.get(id)! + widths[i] / 2))

  function occupy(from: number, to: number) {
    for (const [i, open] of openFrames.entries()) {
      const inset = frameInset * (openFrames.length - i)
      open.left = Math.min(open.left, from - inset)
      open.right = Math.max(open.right, to + inset)
    }
    left = Math.min(left, from)
    right = Math.max(right, to)
  }

  function activate(id: string, y: number) {
    active.get(id)!.push(y)
  }

  function deactivate(id: string, y: number) {
    const starts = active.get(id)!
    const start = starts.pop()
    if (start === undefined) return
    activations.push({
      x: centers.get(id)! - activationWidth / 2 + starts.length * activationShift,
      y: start,
      width: activationWidth,
      height: Math.max(y - start, 8),
    })
  }

  function edgeOf(id: string, rightward: boolean) {
    const center = centers.get(id)!
    const levels = active.get(id)!.length
    if (!levels) return center
    return rightward
      ? center + activationWidth / 2 + (levels - 1) * activationShift
      : center - activationWidth / 2
  }

  function addMessage(message: Message) {
    const { from, to, label } = message
    const size = labelSize(label)
    const [fromCenter, toCenter] = [centers.get(from)!, centers.get(to)!]
    if (from === to) {
      const y = cursor + 6
      const returnY = y + Math.max(24, size.height)
      if (message.activates) activate(to, y)
      const x = edgeOf(from, true)
      arrows.push({ message, fromX: x, toX: x, y, returnY })
      if (message.deactivates) deactivate(from, returnY)
      occupy(fromCenter - 20, x + selfMessageReach + 8 + size.width)
      latest = returnY
      cursor = returnY + 14
      return
    }
    const y = cursor + size.height + 4
    const rightward = fromCenter < toCenter
    const fromX = edgeOf(from, rightward)
    if (message.activates) activate(to, y)
    arrows.push({ message, fromX, toX: edgeOf(to, !rightward), y })
    if (message.deactivates) deactivate(from, y)
    const middle = (fromCenter + toCenter) / 2
    occupy(
      Math.min(fromCenter, toCenter, middle - size.width / 2) - 10,
      Math.max(fromCenter, toCenter, middle + size.width / 2) + 10,
    )
    latest = y
    cursor = y + 14
  }

  function addNote(side: string, over: string[], label: string[]) {
    const size = labelSize(label)
    const spots = over.map((id) => centers.get(id)!)
    const [first, last] = [Math.min(...spots), Math.max(...spots)]
    const spread = over.length > 1 ? last - first + 40 : 0
    const width = Math.max(size.width + 20, spread)
    const x =
      side === 'right'
        ? first + 12
        : side === 'left'
          ? first - 12 - width
          : (first + last - width) / 2
    const height = size.height + 12
    notes.push({ x, y: cursor, width, height, label })
    occupy(x, x + width)
    cursor += height + 12
  }

  for (const step of steps) {
    switch (step.kind) {
      case 'message':
        addMessage(step)
        break
      case 'note':
        addNote(step.side, step.over, step.label)
        break
      case 'activate':
        activate(step.id, latest)
        break
      case 'deactivate':
        deactivate(step.id, latest)
        break
      case 'open': {
        const { keyword, label } = step
        const frame = { x: 0, y: cursor, width: 0, height: 0, keyword, label, dividers: [] }
        frames.push(frame)
        openFrames.push({ frame, left: Infinity, right: -Infinity })
        cursor += keyword === 'rect' ? 8 : Math.max(frameTitleHeight, labelSize(label).height + 8)
        break
      }
      case 'divide':
        openFrames.at(-1)!.frame.dividers.push({ y: cursor, label: step.label })
        cursor += labelSize(step.label).height + 8
        break
      case 'close': {
        const { frame, ...reach } = openFrames.pop()!
        const start = Number.isFinite(reach.left) ? reach.left : 0
        const titleWidth = labelSize([frame.keyword]).width + labelSize(frame.label).width + 48
        const conditionWidths = frame.dividers.map(({ label }) => labelSize(label).width + 20)
        const width = Math.max(titleWidth, ...conditionWidths)
        const end = Math.max(Number.isFinite(reach.right) ? reach.right : 0, start + width)
        Object.assign(frame, { x: start, width: end - start, height: cursor - frame.y })
        occupy(start, end)
        cursor += 12
      }
    }
  }
  const bottom = cursor + 4
  for (const { id } of participants) while (active.get(id)!.length) deactivate(id, bottom)

  const shift = margin - left
  const moved = <T extends { x: number }>(box: T) => ({ ...box, x: box.x + shift })
  return {
    kind: 'sequence' as const,
    width: Math.ceil(right + shift + margin),
    height: Math.ceil(bottom + headerHeight + margin * 2),
    columns: participants.map((participant: Participant, i) => ({
      participant,
      x: centers.get(participant.id)! + shift,
      width: widths[i],
    })),
    headerHeight,
    headerTops: [margin, bottom + margin],
    offsetY: margin,
    frames: frames.map(moved),
    notes: notes.map(moved),
    activations: activations.map(moved),
    arrows: arrows.map((arrow) => ({
      ...arrow,
      fromX: arrow.fromX + shift,
      toX: arrow.toX + shift,
    })),
  }
}

export type SequencePlan = ReturnType<typeof planSequence>
