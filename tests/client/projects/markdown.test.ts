import { expect, test } from 'bun:test'
import { Markdown } from '../../../src/client/projects/markdown'

test('bold text renders inline code while code keeps literal Markdown', () => {
  const html = String(Markdown({ text: '**個人的には `4px` がいい。**\n`**8px**`' }))
  expect(html).toContain('<strong>個人的には <code>4px</code> がいい。</strong>')
  expect(html).toContain('<code>**8px**</code>')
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

test('every code block has its own copy button while inline code has none', () => {
  const html = String(Markdown({ text: '`a`\n```ts\nconst b = 1\n\nb\n```\n```\nc\n```' }))
  expect(html).toContain('<pre><code>const b = 1\n\nb</code></pre><button')
  expect(html.match(/class="copy-button"/g)).toHaveLength(2)
})
