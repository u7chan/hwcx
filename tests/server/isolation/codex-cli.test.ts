import { afterEach, beforeEach, expect, test } from 'bun:test'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname } from 'node:path'
import { codexCli } from '../../../src/server/isolation/codex-cli'
import { findCodexProgram } from '../../../src/server/isolation/codex-program'
import { writeSystemPromptSettings } from '../../../src/server/system-prompt/system-prompt'

let dir: string

beforeEach(() => {
  dir = mkdtempSync(tmpdir() + '/hwcx-codex-cli-')
})

afterEach(() => rmSync(dir, { recursive: true, force: true }))

function writeExecutable(path: string) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, '#!/bin/sh\n')
  chmodSync(path, 0o755)
}

test('Codex starts in a trusted folder and reaches the model only through HWCX', () => {
  writeSystemPromptSettings(dir, { text: 'Be brief.', includeEnvironment: true })
  const tools = [{ server: 'media', url: 'http://192.0.2.10/mcp', tools: ['draw'] }]
  const isolation = { sourceAgentId: 'x', folder: 'app', shown: [], tools, dir }
  const agent = { id: 'a', cli: 'codex' as const, cwd: '/work/a.b "c"', name: 'a', isolation }
  const { replaced } = codexCli.homeFiles(agent, 'GUIDE\n', dir)
  expect(Bun.TOML.parse(replaced['.codex/config.toml']!)).toMatchObject({
    model_provider: 'hwcx',
    model_providers: { hwcx: { base_url: 'http://127.0.0.1:3128/openai/v1' } },
    features: { fast_mode: false },
    projects: { '/work/a.b "c"': { trust_level: 'trusted' } },
    mcp_servers: { media: { url: 'http://127.0.0.1:3128/mcp/media' } },
  })
  expect(replaced['.codex/AGENTS.md']).toStartWith('GUIDE\n')
  expect(codexCli.credentials(dir)).toEqual({})
  expect(codexCli.hosts).toEqual([])
  const instructions = codexCli.options(agent, { dir, task: '--help' })
  expect(instructions[1]).toContain('Be brief.')
  expect(instructions[1]).toContain('`draw`（media）')
  expect(instructions.slice(-2)).toEqual(['--', '--help'])
  expect(codexCli.options(agent, { dir, resumedThread: 'x' }).slice(-2)).toEqual(['resume', 'x'])
})

test('The folder that holds the Codex program is found behind its launcher', () => {
  const path = dir + '/path'
  mkdirSync(path)
  expect(() => findCodexProgram(path)).toThrow('コマンドが見つかりません')
  const launcher = dir + '/lib/node_modules/@openai/codex/bin/codex.js'
  writeExecutable(launcher)
  symlinkSync(launcher, path + '/codex')
  expect(() => findCodexProgram(path)).toThrow('本体が見つかりません')
  const modules = dir + '/lib/node_modules/@openai/codex/node_modules'
  const packaged = `${modules}/@openai/codex-linux-${process.arch}`
  writeExecutable(packaged + '/vendor/triple/bin/codex')
  writeFileSync(packaged + '/package.json', '{}')
  expect(findCodexProgram(path).source).toBe(packaged + '/vendor/triple')
  rmSync(path + '/codex')
  writeExecutable(dir + '/standalone/bin/codex')
  symlinkSync(dir + '/standalone/bin/codex', path + '/codex')
  expect(findCodexProgram(path).source).toBe(dir + '/standalone')
})
