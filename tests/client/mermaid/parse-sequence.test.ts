import { expect, test } from 'bun:test'
import { parseSequence, type Message } from '../../../src/client/mermaid/parse-sequence'

function messagesOf(...lines: string[]) {
  return parseSequence(['sequenceDiagram', ...lines].join('\n'))?.steps.filter(
    (step): step is Message => step.kind === 'message',
  )
}

test('every arrow notation keeps its line and heads', () => {
  const notations: Record<string, [boolean, string, string]> = {
    '->>': [false, 'none', 'arrow'],
    '-->>': [true, 'none', 'arrow'],
    '->': [false, 'none', 'none'],
    '-->': [true, 'none', 'none'],
    '-x': [false, 'none', 'cross'],
    '--x': [true, 'none', 'cross'],
    '-)': [false, 'none', 'open'],
    '--)': [true, 'none', 'open'],
    '<<->>': [false, 'arrow', 'arrow'],
  }
  for (const [arrow, [dashed, startHead, endHead]] of Object.entries(notations))
    expect(messagesOf(`web-app${arrow}API サーバー: 時刻 12:30`)).toMatchObject([
      { from: 'web-app', to: 'API サーバー', label: ['時刻 12:30'], dashed, startHead, endHead },
    ])
})

test('participants keep the declared order, aliases and activation marks', () => {
  const sequence = parseSequence(
    [
      'sequenceDiagram',
      '  autonumber',
      '  actor U as 利用者',
      '  participant S',
      '  U->>+S: 依頼',
      '  S->>D: 保存',
      '  S-->>-U: 応答',
    ].join('\n'),
  )!
  expect(sequence.participants).toEqual([
    { id: 'U', label: ['利用者'], person: true },
    { id: 'S', label: ['S'], person: false },
    { id: 'D', label: ['D'], person: false },
  ])
  expect(sequence.steps).toMatchObject([
    { to: 'S', label: ['1. 依頼'], activates: true, deactivates: false },
    { to: 'D', label: ['2. 保存'], activates: false, deactivates: false },
    { from: 'S', label: ['3. 応答'], activates: false, deactivates: true },
  ])
})

test('blocks and notes are read in order', () => {
  const sequence = parseSequence(
    [
      'sequenceDiagram',
      '  alt 成功',
      '    Note over A,B: 共有<br>メモ',
      '  else 失敗',
      '    note right of A: 片側',
      '  end',
    ].join('\n'),
  )!
  expect(sequence.steps).toEqual([
    { kind: 'open', keyword: 'alt', label: ['成功'] },
    { kind: 'note', side: 'over', over: ['A', 'B'], label: ['共有', 'メモ'] },
    { kind: 'divide', label: ['失敗'] },
    { kind: 'note', side: 'right', over: ['A'], label: ['片側'] },
    { kind: 'close' },
  ])
})

test('semicolons separate statements but not character references', () => {
  expect(
    messagesOf('A->>B: first; B->>A: second; %% 補足')?.map(({ from, label }) => [from, label]),
  ).toEqual([
    ['A', ['first']],
    ['B', ['second']],
  ])
  expect(messagesOf('A->>B: x &lt; y#59; z')?.[0].label).toEqual(['x < y; z'])
  expect(messagesOf('A->>B: R&D; B->>A: ok')).toHaveLength(2)
  expect(messagesOf('A->>B: first; second')).toBeUndefined()
})

test('participants named like keywords keep their messages', () => {
  for (const name of ['participant A', 'activate', 'deactivate A', 'actor'])
    expect(messagesOf(`${name}->>B: x`)).toMatchObject([{ from: name, to: 'B', label: ['x'] }])
})

test('participants whose names differ only in spaces stay separate', () => {
  expect(messagesOf('A B->>A  B: x', 'A  B ->> A\u3000B : y')).toMatchObject([
    { from: 'A B', to: 'A  B' },
    { from: 'A  B', to: 'A\u3000B' },
  ])
})

test('long runs of spaces are read without stalling', () => {
  const spaces = ' '.repeat(10_000)
  const started = performance.now()
  for (const line of [`A->>${spaces}B`, `Note over${spaces}B`, `participant A${spaces}B>`])
    expect(messagesOf(line)).toBeUndefined()
  expect(messagesOf(`A${spaces}->>${spaces}B${spaces}: x`)).toMatchObject([{ from: 'A', to: 'B' }])
  expect(performance.now() - started).toBeLessThan(1000)
})

test('diagrams over the size limits are rejected', () => {
  const messages = (count: number) => Array.from({ length: count }, () => 'A->>B: x')
  const participants = (count: number) =>
    Array.from({ length: count }, (_, i) => `participant P${i}`)
  expect(messagesOf(...messages(300))).toHaveLength(300)
  expect(messagesOf(...messages(301))).toBeUndefined()
  expect(messagesOf(...participants(200))).toEqual([])
  expect(messagesOf(...participants(201))).toBeUndefined()
})

test('unreadable lines reject the whole diagram instead of dropping them', () => {
  for (const line of ['A->>B', 'box 青 グループ', 'end', 'else 失敗', 'loop 毎分'])
    expect(messagesOf('A->>B: x', line)).toBeUndefined()
})
