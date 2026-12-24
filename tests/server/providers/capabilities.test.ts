import { Database } from 'bun:sqlite'
import { expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { agyCapabilities } from '../../../src/server/providers/agy'
import { mcpServersOf, parseClaudeCapabilities } from '../../../src/server/providers/claude'
import { parseCodexCapabilities } from '../../../src/server/providers/codex'

const lines = (...rows: object[]) => rows.map((row) => JSON.stringify(row)).join('\n') + '\n'

test('Claude Code combines loaded and deferred tools and follows later changes', () => {
  const attachment = (type: string, fields: object, extra = {}) => ({
    type: 'attachment',
    attachment: { type, ...fields },
    ...extra,
  })
  const started = [
    attachment('skill_listing', { isInitial: true, names: ['review', 'pdf'] }),
    attachment('deferred_tools_delta', {
      addedNames: ['CronList', 'mcp__docs__read', 'mcp__docs__write', 'mcp__old__run'],
    }),
    attachment('prompt_snapshot', {
      leadingTools: ['mcp__hwcx__notify'],
      tools: [{ name: 'Bash' }, { name: 'mcp__memory__read' }],
    }),
  ]
  expect(parseClaudeCapabilities(lines({ type: 'user' }))).toBeUndefined()
  const read = (...rows: object[]) => {
    const { skills, tools } = parseClaudeCapabilities(lines(...rows))!
    return { skills, mcpServers: mcpServersOf(tools, []) }
  }
  expect(read(...started)).toEqual({
    skills: ['review', 'pdf'],
    mcpServers: ['hwcx', 'memory', 'docs', 'old'],
  })
  const changed = [
    attachment('skill_listing', { isInitial: false, names: ['added'] }),
    attachment('skill_listing', { isInitial: true, names: ['x'] }, { isSidechain: true }),
    attachment('deferred_tools_delta', { addedNames: [], removedNames: ['mcp__old__run'] }),
  ]
  expect(read(...started, ...changed)).toEqual({
    skills: ['review', 'pdf', 'added'],
    mcpServers: ['hwcx', 'memory', 'docs'],
  })
  const relisted = attachment('skill_listing', { isInitial: true, names: ['pdf'] })
  expect(read(...started, relisted).skills).toEqual(['pdf'])
})

test('MCP server names containing the separator are matched with the given servers', () => {
  const tools = ['mcp__team__docs__read', 'mcp__team__ci__run', 'mcp__team__list', 'mcp__a__b__c']
  expect(mcpServersOf(tools, ['team', 'team__docs', 'team__ci'])).toEqual([
    'team__docs',
    'team__ci',
    'team',
    'a',
  ])
})

test('Codex applies tool namespace changes to the announced list', () => {
  const developer = (...texts: string[]) => ({
    type: 'message',
    role: 'developer',
    content: texts.map((text) => ({ type: 'input_text', text })),
  })
  const item = (...texts: string[]) => ({ type: 'response_item', payload: developer(...texts) })
  const tools = (...body: string[]) => ['<tools>', ...body, '</tools>'].join('\n')
  const skills = [
    '<skills_instructions>',
    '- `r0` = `/skills`',
    '- pages:write: Writes pages (file: r0/write/SKILL.md)',
    '- imagegen: (file: r0/imagegen/SKILL.md)',
    '- Note: not a skill',
    '</skills_instructions>',
  ].join('\n')
  const listed = tools('Deferred tool namespaces:', '- mcp__docs: Reads: docs', '- goals: Goals')
  const added = tools('Added deferred tool namespaces:', '- mcp__hwcx')
  const removed = tools('Removed deferred tool namespaces:', '- mcp__docs')
  const servers = (...rows: object[]) => parseCodexCapabilities(lines(...rows))?.mcpServers
  expect(parseCodexCapabilities(lines(item('<permissions>')))).toBeUndefined()
  expect(parseCodexCapabilities(lines(item(skills, listed)))).toEqual({
    skills: ['pages:write', 'imagegen'],
    mcpServers: ['docs'],
  })
  expect(servers(item(listed), item(added))).toEqual(['docs', 'hwcx'])
  expect(servers(item(listed), item(added), item(removed))).toEqual(['hwcx'])
  expect(servers(item(listed), item(tools('No deferred tool namespaces remain.')))).toEqual([])
  const compacted = {
    type: 'compacted',
    payload: {
      replacement_history: [developer(tools('Deferred tool namespaces:', '- mcp__new'))],
    },
  }
  expect(servers(item(listed), compacted)).toEqual(['new'])
})

test('Antigravity reads the lists from its prompt and not from the conversation', async () => {
  const base = await mkdtemp(tmpdir() + '/hwcx-agy-')
  const id = crypto.randomUUID()
  await mkdir(base + '/conversations')
  const db = new Database(base + '/conversations/' + id + '.db')
  db.run('create table gen_metadata (idx integer primary key, data blob)')
  const save = (idx: number, text: string) =>
    db.run('insert into gen_metadata values (?, ?)', [idx, new TextEncoder().encode(text)])
  const skills = '<skills>\n- pdf (/skills/pdf/SKILL.md): Reads (files)\n</skills>'
  const conversation = '<mcp_servers>\n# fake\n</mcp_servers>\n<skills>\n- fake (/x)\n</skills>'
  try {
    expect(await agyCapabilities(crypto.randomUUID(), base)).toBeUndefined()
    save(0, 'summary')
    expect(await agyCapabilities(id, base)).toBeUndefined()
    save(1, skills + conversation)
    expect(await agyCapabilities(id, base)).toEqual({ skills: ['pdf'], mcpServers: [] })
    const servers =
      '<mcp_servers>\n# <serverName>\n# hwcx_docs\nLazy:\nread\n# mine\n</mcp_servers>'
    save(2, servers + skills + conversation)
    save(3, 'summary')
    expect(await agyCapabilities(id, base)).toEqual({
      skills: ['pdf'],
      mcpServers: ['docs', 'mine'],
    })
  } finally {
    db.close()
    await rm(base, { recursive: true, force: true })
  }
})
