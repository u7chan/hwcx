import { expect, test } from 'bun:test'
import { capabilityPrompt, shortLine } from '../../../src/server/isolation/capability-prompt'

const url = 'http://192.0.2.10/mcp'

test('Only what is turned on is listed', () => {
  const tools = [{ server: 'media', url, tools: ['draw'], descriptions: { draw: 'Draws' } }]
  expect(capabilityPrompt({ browserDisabled: true })).toBe('')
  expect(capabilityPrompt({})).toContain('playwright-cli')
  expect(capabilityPrompt({})).not.toContain('MCP')
  const toolsOnly = capabilityPrompt({ tools, browserDisabled: true })
  expect(toolsOnly).not.toContain('playwright-cli')
  expect(toolsOnly).toEndWith('\n  - `draw`（media）: Draws')
})

test('Tools beyond the description budget keep their names', () => {
  const names = Array.from({ length: 12 }, (_, index) => 'tool-' + index)
  const descriptions = Object.fromEntries(names.map((name) => [name, 'x'.repeat(200)]))
  const lines = capabilityPrompt({
    tools: [{ server: 'media', url, tools: [...names, 'constructor'], descriptions }],
    browserDisabled: true,
  }).split('\n')
  expect(lines.filter((line) => line.endsWith('x'))).toHaveLength(10)
  expect(lines.slice(-3)).toEqual([
    '  - `tool-10`（media）',
    '  - `tool-11`（media）',
    '  - `constructor`（media）',
  ])
})

test('Text from an MCP server becomes one short line without control characters', () => {
  expect(shortLine(' a\r\n\n- b\0c\u007f ')).toBe('a - b c')
  expect([...shortLine('😀'.repeat(300))]).toHaveLength(200)
})
