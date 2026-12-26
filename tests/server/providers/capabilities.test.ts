import { Database } from 'bun:sqlite'
import { expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { agyCapabilities } from '../../../src/server/providers/agy'
import { groupByOrigin, skillFileOrigin } from '../../../src/server/providers/capability-sources'
import {
  claudeMcpOrigins,
  claudeSkillOrigin,
  mcpServersOf,
  parseClaudeCapabilities,
} from '../../../src/server/providers/claude'
import { codexMcpOrigins, parseCodexCapabilities } from '../../../src/server/providers/codex'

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
    skills: [
      { name: 'pages:write', path: '/skills/write/SKILL.md' },
      { name: 'imagegen', path: '/skills/imagegen/SKILL.md' },
    ],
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
  const home = { root: base, rootSeenByCli: '/home/agent', imageSource: 'agy' }
  const conversations = base + '/.gemini/antigravity-cli/conversations/'
  await mkdir(conversations, { recursive: true })
  const db = new Database(conversations + id + '.db')
  db.run('create table gen_metadata (idx integer primary key, data blob)')
  const save = (idx: number, text: string) =>
    db.run('insert into gen_metadata values (?, ?)', [idx, new TextEncoder().encode(text)])
  const skills = '<skills>\n- pdf (/work/.agents/skills/pdf/SKILL.md): Reads (files)\n</skills>'
  const conversation = '<mcp_servers>\n# fake\n</mcp_servers>\n<skills>\n- fake (/x)\n</skills>'
  try {
    expect(await agyCapabilities(crypto.randomUUID(), '/work', home)).toBeUndefined()
    save(0, 'summary')
    expect(await agyCapabilities(id, '/work', home)).toBeUndefined()
    save(1, skills + conversation)
    expect(await agyCapabilities(id, '/work', home)).toEqual({
      skills: [{ source: 'project', names: ['pdf'] }],
      mcpServers: [],
    })
    const servers =
      '<mcp_servers>\n# <serverName>\n# hwcx_docs\nLazy:\nread\n# mine\n</mcp_servers>'
    await Bun.write(base + '/.gemini/config/mcp_config.json', '{"mcpServers":{"mine":{}}}')
    save(2, servers + skills + conversation)
    save(3, 'summary')
    expect(await agyCapabilities(id, '/work', home)).toEqual({
      skills: [{ source: 'project', names: ['pdf'] }],
      mcpServers: [
        { source: 'user', names: ['mine'] },
        { source: 'hwcx', names: ['docs'] },
      ],
    })
  } finally {
    db.close()
    await rm(base, { recursive: true, force: true })
  }
})

test('groups follow the source order and keep each plugin apart', () => {
  const origins = {
    a: { source: 'builtin' },
    b: { source: 'plugin', plugin: 'x' },
    c: { source: 'plugin', plugin: 'y' },
    d: { source: 'plugin', plugin: 'x' },
    e: { source: 'user' },
  } as const
  const items = (['a', 'b', 'c', 'd', 'e'] as const).map((name) => ({ name }))
  expect(groupByOrigin(items, ({ name }) => origins[name])).toEqual([
    { source: 'user', names: ['e'] },
    { source: 'plugin', plugin: 'x', names: ['b', 'd'] },
    { source: 'plugin', plugin: 'y', names: ['c'] },
    { source: 'builtin', names: ['a'] },
  ])
})

test('skill files are attributed by where they are stored', () => {
  const codex = {
    builtinDir: '/home/me/.codex/skills/.system',
    pluginsDir: '/home/me/.codex/plugins',
  }
  const originOf = (path: string, cwd = '/home/me/repo/app') =>
    skillFileOrigin(path, cwd, codex, '/home/me')
  expect(originOf('/home/me/.codex/skills/.system/a/SKILL.md')).toEqual({ source: 'builtin' })
  expect(originOf('/home/me/.codex/plugins/cache/market/pages/1.0/skills/a/SKILL.md')).toEqual({
    source: 'plugin',
    plugin: 'pages',
  })
  expect(originOf('/home/me/.agents/skills/a/SKILL.md')).toEqual({ source: 'user' })
  expect(originOf('/home/me/repo/.agents/skills/a/SKILL.md')).toEqual({ source: 'project' })
  expect(originOf('/work/plugins/foo/.agents/skills/a/SKILL.md', '/work/plugins/foo')).toEqual({
    source: 'project',
  })
  expect(originOf('/home/me/repo/.agents/plugins/kit/skills/a/SKILL.md')).toEqual({
    source: 'plugin',
    plugin: 'kit',
  })
  expect(originOf('/etc/codex/skills/a/SKILL.md')).toEqual({ source: 'other' })
})

test('Claude Code and Codex names are attributed with the current files and settings', async () => {
  const base = await mkdtemp(tmpdir() + '/hwcx-origins-')
  const home = base + '/home'
  const repo = base + '/repo'
  const cwd = repo + '/app'
  try {
    await Bun.write(home + '/skills/mine/SKILL.md', '')
    await Bun.write(home + '/commands/team/deploy.md', '')
    await Bun.write(repo + '/.claude/skills/ours/SKILL.md', '')
    const skillSource = (name: string) => claudeSkillOrigin(name, cwd, home)
    expect(skillSource('mine')).toEqual({ source: 'user' })
    expect(skillSource('team:deploy')).toEqual({ source: 'user' })
    expect(skillSource('ours')).toEqual({ source: 'project' })
    expect(skillSource('apps/web:deploy')).toEqual({ source: 'project' })
    expect(skillSource('anthropic-skills:pdf')).toEqual({ source: 'claude-ai' })
    expect(skillSource('pages:write')).toEqual({ source: 'plugin', plugin: 'pages' })
    expect(skillSource('simplify')).toEqual({ source: 'builtin' })

    const configFile = home + '/.claude.json'
    await Bun.write(
      configFile,
      JSON.stringify({
        mcpServers: { 'my.docs': {} },
        projects: { [repo]: { mcpServers: { local: {} } } },
      }),
    )
    await Bun.write(repo + '/.mcp.json', '{"mcpServers":{"shared":{}}}')
    const claudeSource = await claudeMcpOrigins(cwd, ['given'], configFile)
    expect(claudeSource('hwcx')).toEqual({ source: 'hwcx' })
    expect(claudeSource('given')).toEqual({ source: 'hwcx' })
    expect(claudeSource('claude_ai_Gmail')).toEqual({ source: 'connector' })
    expect(claudeSource('plugin_my-kit_docs')).toEqual({ source: 'plugin', plugin: 'my-kit' })
    expect(claudeSource('my_docs')).toEqual({ source: 'user' })
    expect(claudeSource('local')).toEqual({ source: 'project' })
    expect(claudeSource('shared')).toEqual({ source: 'project' })
    expect(claudeSource('memory')).toEqual({ source: 'builtin' })
    expect(claudeSource('removed')).toEqual({ source: 'other' })

    const codexHome = home + '/.codex'
    await mkdir(repo + '/.git')
    await Bun.write(
      base + '/.codex/config.toml',
      '[mcp_servers.my-docs]\nurl = "x"\n[mcp_servers.outside]\nurl = "x"\n',
    )
    await Bun.write(
      codexHome + '/config.toml',
      '[mcp_servers.my-docs]\nurl = "x"\n[mcp_servers.codex_apps_demo]\nurl = "x"\n',
    )
    await Bun.write(repo + '/.codex/config.toml', '[mcp_servers.parent]\nurl = "x"\n')
    await Bun.write(cwd + '/.codex/config.toml', '[mcp_servers.shared]\nurl = "x"\n')
    const codexSource = await codexMcpOrigins(cwd, ['demo-calc'], codexHome)
    expect(codexSource('demo_calc')).toEqual({ source: 'hwcx' })
    expect(codexSource('codex_apps__github')).toEqual({ source: 'connector' })
    expect(codexSource('my_docs')).toEqual({ source: 'user' })
    expect(codexSource('codex_apps_demo')).toEqual({ source: 'user' })
    expect(codexSource('parent')).toEqual({ source: 'project' })
    expect(codexSource('outside')).toEqual({ source: 'other' })
    const outsideGit = await codexMcpOrigins(base + '/plain/app', [], codexHome)
    expect(outsideGit('my_docs')).toEqual({ source: 'user' })
    expect(codexSource('shared')).toEqual({ source: 'project' })
    expect(codexSource('codex_tui')).toEqual({ source: 'builtin' })
    expect(codexSource('removed')).toEqual({ source: 'other' })
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})
