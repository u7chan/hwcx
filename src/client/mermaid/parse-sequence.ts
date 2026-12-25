import { mostEdges, mostNodes } from './graph'
import { labelLines } from './label'
import { statements } from './statements'

export type Participant = { id: string; label: string[]; person: boolean }
export type MessageHead = 'none' | 'arrow' | 'open' | 'cross'
export type Message = {
  kind: 'message'
  from: string
  to: string
  label: string[]
  dashed: boolean
  startHead: MessageHead
  endHead: MessageHead
  activates: boolean
  deactivates: boolean
}
export type SequenceStep =
  | Message
  | { kind: 'note'; side: 'left' | 'right' | 'over'; over: string[]; label: string[] }
  | { kind: 'activate' | 'deactivate'; id: string }
  | { kind: 'open'; keyword: string; label: string[] }
  | { kind: 'divide'; label: string[] }
  | { kind: 'close' }
export type Sequence = { participants: Participant[]; steps: SequenceStep[] }

const participantLine = /^(participant|actor)\s+([^:;<>]+?)(?:\s+as\s+(.+))?$/
const messageLine =
  /^([^:;<>]+?)\s*(<<-->>|<<->>|-->>|->>|-->|->|--\)|-\)|--x|-x)\s*([+-]?)\s*([^:;<>+-][^:;<>]*?)\s*:(.*)$/
const noteLine = /^note\s+(left of|right of|over)\s+([^:;<>]+?)\s*:(.*)$/i
const openLine = /^(loop|alt|opt|par|critical|break|rect)(?:\s+(.*))?$/
const divideLine = /^(?:else|and|option)(?:\s+(.*))?$/

function messageHead(arrow: string): MessageHead {
  if (arrow.endsWith('>>')) return 'arrow'
  if (arrow.endsWith(')')) return 'open'
  return arrow.endsWith('x') ? 'cross' : 'none'
}

export function parseSequence(text: string): Sequence | undefined {
  const [first, ...lines] = statements(text, { quotes: false })
  if (first !== 'sequenceDiagram') return
  const participants = new Map<string, Participant>()
  const steps: SequenceStep[] = []
  let messageNumber: number | undefined
  let depth = 0

  function mention(id: string) {
    if (!participants.has(id)) participants.set(id, { id, label: labelLines(id), person: false })
    return id
  }

  for (const line of lines) {
    if (line === 'autonumber') {
      messageNumber = 1
      continue
    }
    const participant = participantLine.exec(line)
    if (participant) {
      const [, keyword, id, label] = participant
      participants.set(id, { id, label: labelLines(label ?? id), person: keyword === 'actor' })
      continue
    }
    const note = noteLine.exec(line)
    if (note) {
      const over = note[2].split(/\s*,\s*/)
      if (over.length > 2) return
      steps.push({
        kind: 'note',
        side: note[1].toLowerCase().split(' ')[0] as 'left' | 'right' | 'over',
        over: over.map(mention),
        label: labelLines(note[3]),
      })
      continue
    }
    const activation = /^(activate|deactivate)\s+([^:;<>]+)$/.exec(line)
    if (activation) {
      steps.push({
        kind: activation[1] as 'activate' | 'deactivate',
        id: mention(activation[2]),
      })
      continue
    }
    const open = openLine.exec(line)
    if (open) {
      const [, keyword, label = ''] = open
      steps.push({ kind: 'open', keyword, label: keyword === 'rect' ? [] : labelLines(label) })
      depth++
      continue
    }
    const divide = divideLine.exec(line)
    if (divide) {
      if (!depth) return
      steps.push({ kind: 'divide', label: labelLines(divide[1] ?? '') })
      continue
    }
    if (line === 'end') {
      if (!depth) return
      depth--
      steps.push({ kind: 'close' })
      continue
    }
    const message = messageLine.exec(line)
    if (!message) return
    const [, from, arrow, activationMark, to, text] = message
    const label = labelLines(text)
    if (messageNumber) label[0] = `${messageNumber++}. ${label[0] ?? ''}`
    steps.push({
      kind: 'message',
      from: mention(from),
      to: mention(to),
      label,
      dashed: arrow.includes('--'),
      startHead: arrow.startsWith('<<') ? 'arrow' : 'none',
      endHead: messageHead(arrow),
      activates: activationMark === '+',
      deactivates: activationMark === '-',
    })
  }
  const messages = steps.filter(({ kind }) => kind === 'message')
  if (participants.size > mostNodes || messages.length > mostEdges) return
  if (depth || !participants.size) return
  return { participants: [...participants.values()], steps }
}
