import { expect, test } from 'bun:test'
import { parseFlowchart } from '../../../src/client/mermaid/parse-flowchart'

function edgesOf(...lines: string[]) {
  return parseFlowchart(['flowchart TD', ...lines].join('\n'))?.edges.map(
    ({ from, startHead, line, label, endHead, to }) =>
      [from, startHead, line, label.join('/'), endHead, to].filter(Boolean).join(' '),
  )
}

test('every arrow notation keeps its line, heads and label', () => {
  const notations: Record<string, string> = {
    'A-->B': 'A none solid arrow B',
    'A --- B': 'A none solid none B',
    'A ----> B;': 'A none solid arrow B',
    'A -.-> B': 'A none dotted arrow B',
    'A ==> B': 'A none thick arrow B',
    'A <--> B': 'A arrow solid arrow B',
    'A --x B': 'A none solid cross B',
    'A o--o B': 'A circle solid circle B',
    'A -->|"a|b"| B': 'A none solid a|b arrow B',
    'A -- はい --> B': 'A none solid はい arrow B',
    'A--yes---B': 'A none solid yes none B',
    'A -. x y .-> B': 'A none dotted x y arrow B',
    'A == 太線 ==> B': 'A none thick 太線 arrow B',
  }
  for (const [source, expected] of Object.entries(notations))
    expect(edgesOf(source)).toEqual([expected])
})

test('chains and ampersands expand into every edge', () => {
  expect(edgesOf('A -->|1| B -- 2 --> C')).toEqual([
    'A none solid 1 arrow B',
    'B none solid 2 arrow C',
  ])
  expect(edgesOf('A & B --> C & D')).toHaveLength(4)
})

test('node shapes and labels are read, including entities and line breaks', () => {
  const chart = parseFlowchart(
    [
      'graph LR',
      '  A["一行目<br/>projects/&lt;name&gt;"] --> B{判定?}',
      '  B --> C[(DB)] --> D([終端]) --> E((円)) --> F[[手続き]] --> G{{六角}} --> H(丸)',
      '  I[/api/users] --> J[/入出力/] --> my-node:::accent',
      '  style A fill:#f9f',
    ].join('\n'),
  )!
  expect(chart.horizontal).toBe(true)
  expect(chart.nodes.map(({ id, shape, label }) => [id, shape, label.join('/')])).toEqual([
    ['A', 'rect', '一行目/projects/<name>'],
    ['B', 'diamond', '判定?'],
    ['C', 'cylinder', 'DB'],
    ['D', 'stadium', '終端'],
    ['E', 'circle', '円'],
    ['F', 'subroutine', '手続き'],
    ['G', 'hexagon', '六角'],
    ['H', 'round', '丸'],
    ['I', 'rect', '/api/users'],
    ['J', 'slanted', '入出力'],
    ['my-node', 'rect', 'my-node'],
  ])
})

test('semicolons separate statements but not quoted labels or character references', () => {
  const chart = parseFlowchart('graph LR; A["x; y"] --> B[&lt;b&gt;]; B --> C;')!
  expect(chart.nodes.map(({ label }) => label)).toEqual([['x; y'], ['<b>'], ['C']])
  expect(chart.edges).toHaveLength(2)
})

test('numeric colors in styling statements do not hide the statements after them', () => {
  for (const styling of ['style A fill:#123', 'classDef hot fill:#123,stroke:#456'])
    expect(edgesOf('A', `${styling}; A --> B;`)).toEqual(['A none solid arrow B'])
})

test('nodes named like styling keywords keep their edges', () => {
  for (const name of ['Class', 'class', 'style', 'linkStyle'])
    expect(edgesOf(`${name} --> B[&lt;b&gt;]; B --> ${name}`)).toEqual([
      `${name} none solid arrow B`,
      `B none solid arrow ${name}`,
    ])
  expect(edgesOf('A --> style', 'style o--o B; class x--x B')).toEqual([
    'A none solid arrow style',
    'style circle solid circle B',
    'class cross solid cross B',
  ])
  expect(edgesOf('A --> B', 'style A --> B')).toBeUndefined()
})

test('nested subgraphs own the nodes written inside them', () => {
  const chart = parseFlowchart(
    [
      'flowchart TB',
      '  outside --> lan',
      '  subgraph lan["社内 LAN"]',
      '    direction LR',
      '    router --> host',
      '    subgraph 仮想環境',
      '      container',
      '    end',
      '  end',
    ].join('\n'),
  )!
  expect(chart.groups).toEqual([
    { id: 'lan', label: ['社内 LAN'], parent: undefined },
    { id: '仮想環境', label: ['仮想環境'], parent: 'lan' },
  ])
  expect(chart.nodes.map(({ id, group }) => [id, group])).toEqual([
    ['outside', undefined],
    ['router', 'lan'],
    ['host', 'lan'],
    ['container', '仮想環境'],
  ])
})

test('unreadable lines reject the whole chart instead of dropping them', () => {
  for (const line of ['A -- B', 'A -->', 'A@{ shape: cyl } --> B', 'A --> B C', 'end'])
    expect(edgesOf('X --> Y', line)).toBeUndefined()
  expect(parseFlowchart('flowchart TD\nsubgraph open\nA')).toBeUndefined()
  expect(parseFlowchart('gantt\ntitle 計画')).toBeUndefined()
})
