import { expect, test } from 'bun:test'
import { threadTitle } from '../src/server/conversation/threads'

test('thread titles drop pasted content tags and attached files', () => {
  const files = '<attached_files>\n- /tmp/attachments/a/1-image.png\n</attached_files>'
  expect(
    threadTitle(
      '\n\n<pasted_content id="4c43">\nボタン\n\n' + files + '\n</pasted_content id="4c43">\n',
    ),
  ).toBe('ボタン')
  expect(threadTitle(files)).toBe('添付ファイル')
  expect(threadTitle('<attached_files> の書き方')).toBe('<attached_files> の書き方')
})
