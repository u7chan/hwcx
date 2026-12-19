import { expect, test } from 'bun:test'
import { shortAgentId, parseAgentMessage } from '../../src/shared/messaging'

test('short IDs grow in pairs until they identify one agent', () => {
  const id = 'abcdef0123456789abcdef01'
  expect(shortAgentId(id, [{ id }])).toBe('abcdef')
  expect(shortAgentId(id, [{ id }, { id: 'abcdef99' + id.slice(8) }])).toBe('abcdef01')
  expect(shortAgentId(id, [{ id: id.slice(0, -1) + '9' }])).toBe(id)
})

test('only a complete leading agent header is removed from a message', () => {
  const sender = 'abcdef0123456789abcdef01'
  const header = '[hwcx agent ' + sender + ']'
  const body = '  first\nsecond\n'
  expect(parseAgentMessage(header + '\r\n' + body)).toEqual({ sender, body })
  for (const text of [
    header,
    'quoted ' + header + '\nbody',
    header + ' body',
    '[hwcx agent abcdef]\nbody',
    header + '\n ',
  ])
    expect(parseAgentMessage(text)).toBeUndefined()
})
