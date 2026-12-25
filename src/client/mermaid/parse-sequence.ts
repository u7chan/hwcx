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

const participantLine = /^(participant|actor)\s(.+)$/
const messageLine = /^([^:;<>]+?)(<<-->>|<<->>|-->>|->>|-->|->|--\)|-\)|--x|-x)([^:;<>]+):(.*)$/
const noteLine = /^note\s+(left of|right of|over)\s([^:;<>]+):(.*)$/i
const activationLine = /^(activate|deactivate)\s([^:;<>]+)$/
const openLine = /^(loop|alt|opt|par|critical|break|rect)(?:\s+(.*))?$/
const divideLine = /^(?:else|and|option)(?:\s+(.*))?$/

function messageHead(arrow: string): MessageHead {
  if (arrow.endsWith('>>')) return 'arrow'
  if (arrow.endsWith(')')) return 'open'
  return arrow.endsWith('x') ? 'cross' : 'none'
}

function readParticipant(source: string) {
  const separator = source.search(/\sas\s/)
  const id = (separator < 0 ? source : source.slice(0, separator)).trim()
  if (!id || /[:;<>]/.test(id)) return
  return { id, label: labelLines(separator < 0 ? id : source.slice(separator + 4)) }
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
    const declared = participantLine.exec(line)
    const participant = declared && readParticipant(declared[2])
    if (participant) {
      participants.set(participant.id, { ...participant, person: declared[1] === 'actor' })
      continue
    }
    const note = noteLine.exec(line)
    if (note) {
      const over = note[2].split(',').map((id) => id.trim())
      if (over.length > 2 || over.includes('')) return
      steps.push({
        kind: 'note',
        side: note[1].toLowerCase().split(' ')[0] as 'left' | 'right' | 'over',
        over: over.map(mention),
        label: labelLines(note[3]),
      })
      continue
    }
    const activation = activationLine.exec(line)
    if (activation) {
      steps.push({
        kind: activation[1] as 'activate' | 'deactivate',
        id: mention(activation[2].trim()),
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
    const target = message && /^\s*([+-]?)\s*([^\s+-].*)$/.exec(message[3])
    if (!target) return
    const [, from, arrow, , text] = message
    const [, activationMark, to] = target
    const label = labelLines(text)
    if (messageNumber) label[0] = `${messageNumber++}. ${label[0] ?? ''}`
    steps.push({
      kind: 'message',
      from: mention(from.trim()),
      to: mention(to.trim()),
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
