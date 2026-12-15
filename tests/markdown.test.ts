import { expect, test } from 'bun:test'
import { Markdown } from '../src/client/projects/markdown'

test('bold text renders inline code while code keeps literal Markdown', () => {
  const html = String(Markdown({ text: '**個人的には `4px` がいい。**\n`**8px**`' }))
  expect(html).toContain('<strong>個人的には <code>4px</code> がいい。</strong>')
  expect(html).toContain('<code>**8px**</code>')
})
