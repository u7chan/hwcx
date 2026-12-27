import { expect, test } from 'bun:test'
import { Markdown } from '../../../src/client/projects/markdown'

test('bold text renders inline code while code keeps literal Markdown', () => {
  const html = String(Markdown({ text: '**個人的には `4px` がいい。**\n`**8px**`' }))
  expect(html).toContain('<strong>個人的には <code>4px</code> がいい。</strong>')
  expect(html).toContain('<code>**8px**</code>')
})

test('inline code closes with the same number of backticks it opened with', () => {
  const cases = [
    ['```foo``` は区切り', '<code>foo</code> は区切り'],
    ['```` ``` ```` は区切り', '<code>```</code> は区切り'],
    ['**``a`b``** と `c`', '<strong><code>a`b</code></strong> と <code>c</code>'],
    ['``閉じない` と [例](https://example.com)', '``閉じない` と <a href="https://example.com"'],
  ]
  for (const [text, expected] of cases)
    expect(String(Markdown({ text }))).toContain(`<p>${expected}`)
})

test('bare URLs become links without the surrounding punctuation', () => {
  const links = (text: string) =>
    [...String(Markdown({ text })).matchAll(/<a href="([^"]*)"[^>]*>([^<]*)<\/a>/g)].map(
      ([, url, label]) => [url, label],
    )
  const url = 'https://example.com/a-b/c_1?x=1#top'
  for (const text of [
    `**モック:** ${url}（今はあなただけが見られます）`,
    `詳細は ${url}。`,
    `See (${url}).`,
    `**${url}**`,
  ])
    expect(links(text)).toEqual([[url, url]])
  expect(links(`[資料](${url})`)).toEqual([[url, '資料']])
  expect(links('`' + url + '`')).toEqual([])
})

test('file links show only their label', () => {
  const html = String(
    Markdown({
      text: '- [index.tsx](file:///home/me/app/index.tsx), [`a.css`](file:///home/me/app/a.css#L1-L9): 変更',
    }),
  )
  expect(html).toContain('<li>index.tsx, <code>a.css</code>: 変更</li>')
})

test('file links pass through localLink before falling back to their label', () => {
  const html = String(
    Markdown({
      text: '[内](file:///repo/a.ts) [外](file:///other/b.ts)',
      localLink: (href, label) => (href.startsWith('file:///repo/') ? ['LINK:', label] : undefined),
    }),
  )
  expect(html).toContain('LINK:内 外')
})

test('single asterisks emphasize words and phrases in Japanese prose and lists', () => {
  const html = String(
    Markdown({ text: 'ラテン語の*luna*は *lux*（光）と同系です。\n* *lunar module*（月着陸船）' }),
  )
  expect(html).toContain('ラテン語の<strong>luna</strong>は <strong>lux</strong>（光）')
  expect(html).toContain('<li><strong>lunar module</strong>（月着陸船）</li>')
})

test('literal asterisks in code, multiplication and globs remain unchanged', () => {
  const html = String(Markdown({ text: '`*luna*` 2*3*4 a * b * c *.ts *.js' }))
  expect(html).toContain('<code>*luna*</code> 2*3*4 a * b * c *.ts *.js')
})

test('br tags in table cells become line breaks', () => {
  const html = String(
    Markdown({
      text: '| A<br>B |\n| --- |\n| **できる**<BR/>オプションなし<br />（27 件） |\n| **前半 `gh`<br>後半 `gh`** `<br>` |',
    }),
  )
  expect(html).toContain('<th>A<br/>B</th>')
  expect(html).toContain('<td><strong>できる</strong><br/>オプションなし<br/>（27 件）</td>')
  expect(html).toContain(
    '<td><strong>前半 <code>gh</code><br/>後半 <code>gh</code></strong> <code>&lt;br&gt;</code></td>',
  )
})

test('table separators may use fewer than three hyphens', () => {
  const html = String(Markdown({ text: '| A | B | C |\n|-|:-:|--:|\n| 1 | 2 | 3 |' }))
  expect(html).toContain('<td>1</td>')
  expect(html).toContain('<td style="text-align:center">2</td>')
  expect(html).toContain('<td style="text-align:right">3</td>')
})

test('list items containing pipes do not become a table', () => {
  const html = String(Markdown({ text: '- A | B\n- | -\n- C | D | E' }))
  expect(html).toContain('<ul><li>A | B</li><li>| -</li><li>C | D | E</li></ul>')
})

test('indented list items render as lists', () => {
  const html = String(Markdown({ text: '3. 見出し\n\n   * 項目 A\n\n   * 項目 B' }))
  expect(html).toContain('<ul><li>項目 A</li></ul>')
  expect(html).toContain('<ul><li>項目 B</li></ul>')
})

test('code fences indented inside list items render as code blocks without the indent', () => {
  const html = String(
    Markdown({
      text: '1. 実行\n2. 登録\n   ```\n   if x; then\n     **run**\n\n  fi\n   ```\n3. 確認',
    }),
  )
  expect(html).toContain('<li>登録</li></ol><div class="code-block">')
  expect(html).toContain('<code>if x; then\n  **run**\n\nfi</code>')
  expect(html).toContain('<ol start="3"><li>確認</li></ol>')
})

test('longer code fences keep shorter fences inside as code', () => {
  const html = String(Markdown({ text: '````\n## 案\n```\n図\n```\n1. 項目\n````\n**続き**' }))
  expect(html.match(/class="code-block"/g)).toHaveLength(1)
  expect(html).toContain('```\n図\n```')
  expect(html).toContain('<strong>続き</strong>')
})

test('lines with backticks after the opening run do not start a code block', () => {
  for (const line of ['```` ``` ```` は区切り', '```foo``` は区切り']) {
    const html = String(Markdown({ text: `${line}\n\n**続き**` }))
    expect(html).not.toContain('class="code-block"')
    expect(html).toContain('<strong>続き</strong>')
  }
})

test('sub tags render as subscript outside code', () => {
  const html = String(
    Markdown({
      text: '- **Claude Code** <sub>v2.1.123</sub>\n- <SUB>`v0.123.0`</SUB>\n- `<sub>literal</sub>` <sub>unclosed',
    }),
  )
  expect(html).toContain('<li><strong>Claude Code</strong> <sub>v2.1.123</sub></li>')
  expect(html).toContain('<li><sub><code>v0.123.0</code></sub></li>')
  expect(html).toContain('<li><code>&lt;sub&gt;literal&lt;/sub&gt;</code> &lt;sub&gt;unclosed</li>')
})

test('relative links are parsed only in previews and outside code', () => {
  const text = '[手順](./setup.md#起動) `[例](example.md)` [外部](https://example.com)'
  const targets: string[] = []
  Markdown({
    text,
    localLink: (href, label) => {
      targets.push(href)
      return label
    },
  })
  expect(targets).toEqual(['./setup.md#起動'])
  expect(String(Markdown({ text }))).toContain('[手順](./setup.md#起動)')
})

test('bare and named IPv6 loopback links reach the URL resolver', () => {
  const url = 'http://[::1]:3100/path?q=1#top'
  const links: string[] = []
  Markdown({
    text: `${url}。**[起動中](${url})**`,
    webLink: (href) => {
      links.push(href)
      return undefined
    },
  })
  expect(links).toEqual([url, url])
})
