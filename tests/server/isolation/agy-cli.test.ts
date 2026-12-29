import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { agyCli } from '../../../src/server/isolation/agy-cli'
import { isAgyLoggedIn, readAgyLogin } from '../../../src/server/isolation/agy-login'
import { writeSystemPromptSettings } from '../../../src/server/system-prompt/system-prompt'

let dir: string

beforeEach(() => {
  dir = mkdtempSync(tmpdir() + '/hwcx-agy-cli-')
})

afterEach(() => rmSync(dir, { recursive: true, force: true }))

test('The login counts only when both files exist, even if one is empty', () => {
  writeFileSync(dir + '/antigravity-oauth-token-unified', '{}')
  expect(isAgyLoggedIn(dir)).toBe(false)
  writeFileSync(dir + '/antigravity-oauth-token-unified-session', '')
  expect(isAgyLoggedIn(dir)).toBe(true)
  expect(readAgyLogin(dir)).toEqual([
    { name: 'antigravity-oauth-token-unified', content: '{}' },
    { name: 'antigravity-oauth-token-unified-session', content: '' },
  ])
})

test('Antigravity starts in a trusted folder with the guide and the system prompt', () => {
  writeSystemPromptSettings(dir, { text: 'Be brief.', includeEnvironment: true })
  const tools = [{ server: 'media', url: 'http://192.0.2.10/mcp', tools: ['draw'] }]
  const isolation = { sourceAgentId: 'x', folder: 'app', shown: [], tools, dir }
  const agent = { id: 'a', cli: 'agy' as const, cwd: '/work', name: 'a', isolation }
  const { replaced } = agyCli.homeFiles(agent, 'GUIDE', dir)
  const settings = JSON.parse(replaced['.gemini/antigravity-cli/settings.json']!)
  expect(settings.trustedWorkspaces).toEqual(['/work'])
  expect(JSON.parse(replaced['.gemini/config/mcp_config.json']!)).toEqual({
    mcpServers: { media: { serverUrl: 'http://127.0.0.1:3128/mcp/media' } },
  })
  const rules = replaced['.gemini/config/rules/hwcx.md']!
  expect(rules).toStartWith('---\ntrigger: always_on\n---\n隔離環境で使えるもの:')
  expect(rules.indexOf('`draw`')).toBeLessThan(rules.indexOf('GUIDE'))
  expect(rules).toContain('Be brief.')
  expect(Object.keys(replaced).some((path) => path.includes('oauth'))).toBe(false)
  expect(agyCli.options(agent, { dir, task: 'Build' }).slice(-2)).toEqual([
    '--prompt-interactive',
    'Build',
  ])
  expect(agyCli.options(agent, { dir, resumedThread: 'x' }).slice(-2)).toEqual([
    '--conversation',
    'x',
  ])
})
