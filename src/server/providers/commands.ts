import type { Target } from '../projects/agents'
import { dirname } from 'node:path'
import { mkdir } from 'node:fs/promises'
import { agyOptions } from './agy'
import { contextDir } from './claude'
import { uuidPattern } from '../uuid'

const claudeOptions = [
  '--settings',
  JSON.stringify({ env: { HWCX_CONTEXT_DIR: contextDir } }),
  '--plugin-dir',
  // Keep the exact argv used by existing terminals launched from src/server.
  dirname(import.meta.dir) + '/../../claude-mod',
]
const resumeFlags = { codex: 'resume', agy: '--conversation', claude: '--resume' }
export function launchCommand({ cli, model, effort }: Target) {
  if (cli === 'agy')
    return model ? ['agy', '--model', model + (effort ? '-' + effort : '')] : ['agy']
  if (cli === 'claude')
    return ['claude', ...(model ? ['--model', model] : []), ...(effort ? ['--effort', effort] : [])]
  return [
    'codex',
    '--no-daemon',
    ...(model ? ['-m', model] : []),
    ...(effort ? ['-c', `model_reasoning_effort="${effort}"`] : []),
    '-c',
    'tui.terminal_title=["thread-id"]',
  ]
}

function options(cli: Target['cli']) {
  return cli === 'agy' ? agyOptions : cli === 'claude' ? claudeOptions : []
}

export async function prepareCommand(agent: Target) {
  if (agent.cli === 'claude') await mkdir(contextDir, { recursive: true, mode: 0o700 })
  return [...launchCommand(agent), ...options(agent.cli)]
}

// Only for reconnecting to built-in terminals started before CLI defaults were used.
const legacySettings = {
  codex: { model: 'gpt-6-luna', effort: 'medium' },
  claude: { model: 'haiku' },
  agy: { model: 'gemini-4-hydrogen', effort: 'medium' },
}

export function matchesCommand(agent: Target, args: string[]) {
  const { cli } = agent
  function matches(command: string[]) {
    // Terminals launched before context support have only the base command.
    const expected = args.length === command.length ? command : [...command, ...options(cli)]
    const extra = args.slice(expected.length)
    const resume = extra.length === 2 && extra[0] === resumeFlags[cli] && uuidPattern.test(extra[1])
    return expected.every((arg, i) => args[i] === arg) && (!extra.length || resume)
  }
  return (
    matches(launchCommand(agent)) ||
    (agent.id === cli &&
      !agent.model &&
      matches(launchCommand({ ...agent, ...legacySettings[cli] })))
  )
}
