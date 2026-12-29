import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { codexHome } from '../providers/cli-homes'
import { systemPromptArgs } from '../system-prompt/system-prompt'
import { isolatedSystemPrompt } from './capability-prompt'
import { openAiHost, openAiPath, openChatGptRelay } from './chatgpt-relay'
import { codexEnvironment, findCodexProgram } from './codex-program'
import { givenMcpUrls, relayUrl, type IsolatedCli } from './isolated-cli'

const codexGuide =
  '- Codex に組み込まれた Web 検索と画像の生成は使えません。imagegen などのスキルに書かれていても、試さないでください\n'
const inheritedSettings = ['model', 'model_reasoning_effort']
const userGuides = ['AGENTS.override.md', 'AGENTS.md']
const toolTimeoutSeconds = 11 * 60

type TomlTable = { [key: string]: string | number | boolean | TomlTable }

function toToml(table: TomlTable, parents: string[] = []): string[] {
  return Object.entries(table).flatMap(([key, value]) => {
    const path = [...parents, JSON.stringify(key)]
    return typeof value === 'object'
      ? toToml(value, path)
      : [`${path.join('.')} = ${JSON.stringify(value)}`]
  })
}

function readUserSettings(home: string): TomlTable {
  try {
    const settings = Bun.TOML.parse(readFileSync(home + '/config.toml', 'utf8')) as TomlTable
    return Object.fromEntries(
      inheritedSettings.flatMap((key) =>
        typeof settings[key] === 'string' ? [[key, settings[key]]] : [],
      ),
    )
  } catch {
    return {}
  }
}

function readUserGuide(home: string) {
  const name = userGuides.find((guide) => existsSync(home + '/' + guide))
  return name ? '\n' + readFileSync(home + '/' + name, 'utf8') : ''
}

export const codexCli: IsolatedCli = {
  hosts: [],
  env: codexEnvironment,
  credentials: () => ({}),
  program: findCodexProgram,
  modelRelay: { path: openAiPath, host: openAiHost, open: openChatGptRelay },
  homeFiles(agent, guide) {
    const mcpServers = Object.entries(givenMcpUrls(agent)).map(([name, url]) => [
      name,
      { url, tool_timeout_sec: toolTimeoutSeconds },
    ])
    const settings: TomlTable = {
      ...readUserSettings(codexHome),
      check_for_update_on_startup: false,
      analytics: { enabled: false },
      features: {
        apps: false,
        fast_mode: false,
        image_generation: false,
        plugins: false,
        ultrafast_mode: false,
      },
      model_provider: 'hwcx',
      model_providers: {
        hwcx: {
          name: 'ChatGPT plan',
          base_url: relayUrl + openAiPath.slice(0, -1),
          wire_api: 'responses',
          requires_openai_auth: false,
          supports_websockets: false,
        },
      },
      projects: { [agent.cwd]: { trust_level: 'trusted' } },
      mcp_servers: Object.fromEntries(mcpServers),
    }
    return {
      replaced: {
        '.codex/config.toml': toToml(settings).join('\n') + '\n',
        '.codex/AGENTS.md': guide + codexGuide + readUserGuide(codexHome),
      },
    }
  },
  sharedFolders: [{ source: homedir() + '/.agents', path: '.agents' }],
  options(agent, { dir, resumedThread, task }) {
    return [
      ...systemPromptArgs('codex', isolatedSystemPrompt(dir, agent.isolation)),
      ...(resumedThread ? ['resume', resumedThread] : []),
      ...(task ? ['--', task] : []),
    ]
  },
}
