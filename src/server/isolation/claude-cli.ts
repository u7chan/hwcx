import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { claudeHome } from '../providers/cli-homes'
import { readSettings } from '../settings'
import { systemPromptArgs } from '../system-prompt/system-prompt'
import { isolatedSystemPrompt } from './capability-prompt'
import { givenMcpUrls, type IsolatedCli } from './isolated-cli'
import { IsolationError } from './isolation-error'
import { homeInside, optInside } from './paths'
import { readClaudeToken } from './settings'

const plugin = resolve(import.meta.dir, '../../../claude-mod')
const pluginInside = optInside + '/claude-mod'
const claudeHomeInside = homeInside + '/.claude'
const inheritedSettings = ['model', 'modelSettings', 'theme', 'language']

export const claudeCli: IsolatedCli = {
  hosts: ['api.anthropic.com'],
  env: { CLAUDE_CONFIG_DIR: claudeHomeInside, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' },
  credentials(dir) {
    const token = readClaudeToken(dir)
    if (!token) throw new IsolationError('長期トークンを読み出せません。登録し直してください')
    return { env: { CLAUDE_CODE_OAUTH_TOKEN: token } }
  },
  secretPattern: /sk-ant-oat\d+-[\w-]{20,}/,
  homeFiles({ cwd }, guide) {
    const settings = readSettings<Record<string, unknown>>(claudeHome + '/settings.json', {})
    const userGuide = claudeHome + '/CLAUDE.md'
    return {
      replaced: {
        '.claude/settings.json': JSON.stringify({
          ...Object.fromEntries(inheritedSettings.map((key) => [key, settings[key]])),
          skipDangerousModePermissionPrompt: true,
        }),
        '.claude/CLAUDE.md':
          guide + (existsSync(userGuide) ? '\n' + readFileSync(userGuide, 'utf8') : ''),
      },
      initial: {
        '.claude/.claude.json': JSON.stringify({
          hasCompletedOnboarding: true,
          projects: { [cwd]: { hasTrustDialogAccepted: true } },
        }),
      },
    }
  },
  sharedFolders: [
    { source: claudeHome + '/skills', path: '.claude/skills' },
    { source: homedir() + '/.agents', path: '.agents' },
  ],
  toolFolders: [{ source: plugin, target: pluginInside }],
  options(agent, { dir, resumedThread, task }) {
    const mcpServers = Object.fromEntries(
      Object.entries(givenMcpUrls(agent)).map(([name, url]) => [name, { type: 'http', url }]),
    )
    return [
      ...(agent.isolation.tools ? ['--mcp-config', JSON.stringify({ mcpServers })] : []),
      '--settings',
      JSON.stringify({ env: { HWCX_CONTEXT_DIR: claudeHomeInside + '/hwcx-context' } }),
      ...['--plugin-dir', pluginInside],
      ...systemPromptArgs('claude', isolatedSystemPrompt(dir, agent.isolation)),
      ...(resumedThread ? ['--resume', resumedThread] : []),
      ...(task ? ['--', task] : []),
    ]
  },
}
