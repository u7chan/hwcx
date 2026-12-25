import { expect, test } from 'bun:test'
import { parseEr } from '../../../src/client/mermaid/parse-er'

test('cardinalities on both sides are read for every notation', () => {
  const one = { optional: false, many: false }
  const maybeOne = { optional: true, many: false }
  const some = { optional: false, many: true }
  const any = { optional: true, many: true }
  const notations = {
    '||--o{': [one, any, false],
    '|o--||': [maybeOne, one, false],
    '}|..|{': [some, some, true],
    '}o--o|': [any, maybeOne, false],
  }
  for (const [mark, [fromCardinality, toCardinality, dashed]] of Object.entries(notations))
    expect(parseEr(`erDiagram\nCUSTOMER ${mark} LINE-ITEM: "含む"`)?.relations).toEqual([
      {
        from: 'CUSTOMER',
        to: 'LINE-ITEM',
        fromCardinality,
        toCardinality,
        dashed,
        label: ['含む'],
      },
    ] as never)
})

test('attributes keep their keys and comments', () => {
  const { entities } = parseEr(
    [
      'erDiagram',
      '  users["利用者"] {',
      '    uuid id PK "主キー"',
      '    uuid team_id PK, FK',
      '    varchar(255) email',
      '  }',
      '  teams {}',
    ].join('\n'),
  )!
  expect(entities).toEqual([
    {
      id: 'users',
      label: ['利用者'],
      attributes: [
        ['uuid', 'id', 'PK', '主キー'],
        ['uuid', 'team_id', 'PK, FK', ''],
        ['varchar(255)', 'email', '', ''],
      ],
    },
    { id: 'teams', label: ['teams'], attributes: [] },
  ])
})

test('a second statement on the same line is not swallowed by a label', () => {
  const { relations } = parseEr('erDiagram\nA ||--|| B : has; B ||--|| C : "x; y"')!
  expect(relations.map(({ to, label }) => [to, label])).toEqual([
    ['B', ['has']],
    ['C', ['x; y']],
  ])
})

test('entities named like styling keywords keep their relations', () => {
  for (const name of ['CLASS', 'class', 'style', 'click']) {
    const { entities, relations } = parseEr(`erDiagram\n${name} ||--o{ STUDENT : has#32;many`)!
    expect(entities.map(({ id }) => id)).toEqual([name, 'STUDENT'])
    expect(relations.map(({ label }) => label)).toEqual([['has many']])
  }
})

test('entities whose names differ only in spaces stay separate', () => {
  const names = ['A B', 'A  B', 'A\u3000B']
  const { entities } = parseEr(`erDiagram\n${names.map((name) => `"${name}"`).join('\n')}`)!
  expect(entities.map(({ id }) => id)).toEqual(names)
})

test('unreadable lines reject the whole diagram instead of dropping them', () => {
  for (const line of ['A one to many B : has', 'A {', 'A ||--o{'])
    expect(parseEr(`erDiagram\nX ||--|| Y : z\n${line}`)).toBeUndefined()
})
