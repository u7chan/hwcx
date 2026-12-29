import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { agyTitleOptions } from '../providers/agy'
import { agyConfigFolder, agyFolder, agyHome } from '../providers/cli-homes'
import { readSettings } from '../settings'
import { readSystemPromptSettings, taggedSystemPrompt } from '../system-prompt/system-prompt'
import { readAgyLogin } from './agy-login'
import { capabilityPrompt } from './capability-prompt'
import { givenMcpUrls, type IsolatedCli } from './isolated-cli'
import { IsolationError } from './isolation-error'

const userRules = ['GEMINI.md', 'AGENTS.md', 'config/GEMINI.md', 'config/AGENTS.md']
const alwaysOn = '---\ntrigger: always_on\n---'
const geminiHome = homedir() + '/.gemini'

export const agyCli: IsolatedCli = {
  hosts: [
    'daily-cloudcode-pa.googleapis.com',
    'cloudcode-pa.googleapis.com',
    'aicode.googleapis.com',
    'oauth2.googleapis.com',
    'www.googleapis.com',
  ],
  env: { AGY_CLI_FORCE_FILE_TOKEN_STORAGE: '1', AGY_CLI_DISABLE_AUTO_UPDATE: '1' },
  credentials() {
    try {
      return {
        files: Object.fromEntries(
          readAgyLogin().map(({ name, content }) => [agyFolder + '/' + name, content]),
        ),
      }
    } catch {
      throw new IsolationError('Antigravity のログインを読み出せません。ログインし直してください')
    }
  },
  secretPattern: /ya29\.[\w.-]{20,}|1\/\/[\w-]{20,}/,
  homeFiles(agent, guide, dir) {
    const { cwd } = agent
    const { model } = readSettings<{ model?: string }>(agyHome + '/settings.json', {})
    const systemPrompt = taggedSystemPrompt(readSystemPromptSettings(dir).text)
    const inheritedRules = userRules.filter((name) => existsSync(geminiHome + '/' + name))
    return {
      replaced: {
        [agyFolder + '/settings.json']: JSON.stringify({
          model,
          allowNonWorkspaceAccess: true,
          trustedWorkspaces: [cwd],
        }),
        [agyFolder + '/cache/onboarding.json']: JSON.stringify({
          consumerOnboardingComplete: true,
          onboardingComplete: true,
        }),
        [agyConfigFolder + '/mcp_config.json']: JSON.stringify({
          mcpServers: Object.fromEntries(
            Object.entries(givenMcpUrls(agent)).map(([name, serverUrl]) => [name, { serverUrl }]),
          ),
        }),
        [agyConfigFolder + '/rules/hwcx.md']: [
          alwaysOn,
          capabilityPrompt(agent.isolation),
          guide,
          systemPrompt,
        ]
          .filter(Boolean)
          .join('\n'),
        ...Object.fromEntries(
          inheritedRules.map((name) => [
            '.gemini/' + name,
            readFileSync(geminiHome + '/' + name, 'utf8'),
          ]),
        ),
      },
    }
  },
  sharedFolders: [
    { source: homedir() + '/' + agyConfigFolder + '/skills', path: agyConfigFolder + '/skills' },
    { source: homedir() + '/.agents', path: '.agents' },
  ],
  options({ cwd }, { resumedThread, task }) {
    return [
      ...agyTitleOptions(cwd),
      ...(resumedThread ? ['--conversation', resumedThread] : []),
      ...(task ? ['--prompt-interactive', task] : []),
    ]
  },
}
