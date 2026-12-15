import type { Target } from '../projects/agents'
import { dirname } from 'node:path'
import { mkdir } from 'node:fs/promises'
import { agyContextInTitleOptions } from './agy'
import { contextDir } from './claude'
import { uuidPattern } from '../uuid'

const pluginDirAsLaunchedFromSrcServer = dirname(import.meta.dir) + '/../../claude-mod'
const claudeOptions = [
  '--settings',
  JSON.stringify({ env: { HWCX_CONTEXT_DIR: contextDir } }),
  '--plugin-dir',
  pluginDirAsLaunchedFromSrcServer,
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
  return cli === 'agy' ? agyContextInTitleOptions : cli === 'claude' ? claudeOptions : []
}

export async function prepareCommand(agent: Target, resumedThread?: string) {
  if (agent.cli === 'claude') await mkdir(contextDir, { recursive: true, mode: 0o700 })
  return [
    ...launchCommand(agent),
    ...options(agent.cli),
    ...(resumedThread ? [resumeFlags[agent.cli], resumedThread] : []),
  ]
}

export function matchesCommand(agent: Target, args: string[]) {
  const expected = [...launchCommand(agent), ...options(agent.cli)]
  const extra = args.slice(expected.length)
  const resume =
    extra.length === 2 && extra[0] === resumeFlags[agent.cli] && uuidPattern.test(extra[1])
  return expected.every((arg, i) => args[i] === arg) && (!extra.length || resume)
}
