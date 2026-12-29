import { legacyPluginDir, messagingOptions } from '../messaging/config'
import {
  codexPostponedCompaction,
  type permissionModes,
  type Provider,
  type PermissionMode,
} from '../../shared/project'
import {
  agyStandardCompactionWindows,
  defaultAppSettings,
  postponedCompactionWindows,
} from '../../shared/app-settings'
import type { Target } from '../projects/agents'
import { dirname } from 'node:path'
import { mkdir } from 'node:fs/promises'
import { agyTitleOptions, legacyAgyTitleOptions } from './agy'
import { contextDir } from './claude'
import { uuidPattern } from '../uuid'
import { splitSystemPromptArgs, systemPromptArgs } from '../system-prompt/system-prompt'

const pluginDirAsLaunchedFromSrcServer = dirname(import.meta.dir) + '/../../claude-mod'
const claudeOptions = [
  '--settings',
  JSON.stringify({ env: { HWCX_CONTEXT_DIR: contextDir } }),
  '--plugin-dir',
  pluginDirAsLaunchedFromSrcServer,
]
const codexResumeOptions = ['-c', 'check_for_update_on_startup=false']
const resumeFlags = { codex: 'resume', agy: '--conversation', claude: '--resume' }

const permissionArgs: {
  [P in Provider]: Record<(typeof permissionModes)[P][number], string[]> &
    Partial<Record<PermissionMode, string[]>>
} = {
  codex: {
    ask: ['--sandbox', 'workspace-write', '--ask-for-approval', 'on-request'],
    auto: ['--approve-for-me'],
    'read-only': ['--sandbox', 'read-only', '--ask-for-approval', 'on-request'],
    bypass: ['--sandbox', 'danger-full-access', '--ask-for-approval', 'never'],
  },
  claude: {
    ask: ['--permission-mode', 'default'],
    edits: ['--permission-mode', 'acceptEdits'],
    auto: ['--permission-mode', 'auto'],
    plan: ['--permission-mode', 'plan'],
    bypass: ['--permission-mode', 'bypassPermissions'],
  },
  agy: {
    edits: ['--mode', 'accept-edits'],
    auto: ['--mode', 'auto'],
    plan: ['--mode', 'plan'],
    bypass: ['--dangerously-skip-permissions'],
  },
}

export function isLaunchablePermissionMode(
  provider: Provider,
  mode: unknown,
): mode is PermissionMode {
  return typeof mode === 'string' && Object.hasOwn(permissionArgs[provider], mode)
}

const skillsOffArgs = {
  claude: ['--disallowedTools', 'Skill'],
  codex: ['-c', 'skills.include_instructions=false'],
}

const compactionFlag = '--autocompact'
const defaultPostponedCompaction = String(defaultAppSettings.postponedCompactionWindow)

export function launchCommand(agent: Target, postponedCompaction = defaultPostponedCompaction) {
  const { cli, model, effort, skillsDisabled, compactionPostponed } = agent
  const modes: Partial<Record<PermissionMode, string[]>> = permissionArgs[cli]
  const permissions = agent.permissionMode ? modes[agent.permissionMode] : []
  if (!permissions) throw new Error('Unsupported permission mode')
  if (cli === 'agy')
    return [
      'agy',
      ...permissions,
      ...(model ? ['--model', model + (effort ? '-' + effort : '')] : []),
    ]
  if (cli === 'claude')
    return [
      'claude',
      ...permissions,
      ...(model ? ['--model', model] : []),
      ...(effort ? ['--effort', effort] : []),
      ...(skillsDisabled ? skillsOffArgs.claude : []),
      ...(compactionPostponed ? [compactionFlag, postponedCompaction] : []),
    ]
  return [
    'codex',
    '--no-daemon',
    ...permissions,
    ...(model ? ['-m', model] : []),
    ...(effort ? ['-c', `model_reasoning_effort="${effort}"`] : []),
    ...(skillsDisabled ? skillsOffArgs.codex : []),
    ...(compactionPostponed
      ? [
          '-c',
          `model_context_window=${codexPostponedCompaction.contextWindow}`,
          '-c',
          `model_auto_compact_token_limit=${codexPostponedCompaction.threshold}`,
        ]
      : []),
    '-c',
    'tui.terminal_title=["thread-id"]',
  ]
}

const agyCompactionOverride = (tokens: number) => `AGY_CLI_AUTO_COMPACT_OVERRIDE=${tokens}`

function options({ cli, cwd }: Target) {
  return cli === 'agy' ? agyTitleOptions(cwd) : cli === 'claude' ? claudeOptions : []
}

export async function prepareCommand(
  agent: Target,
  resumedThread?: string,
  messaging: string[] = [],
  systemPrompt = '',
  settings = defaultAppSettings,
) {
  if (agent.cli === 'claude') await mkdir(contextDir, { recursive: true, mode: 0o700 })
  const agyWindow = agent.compactionPostponed
    ? settings.agyPostponedCompactionWindow
    : settings.agyStandardCompactionWindow
  return [
    ...(agent.cli === 'agy' ? ['env', agyCompactionOverride(agyWindow)] : []),
    ...launchCommand(agent, String(settings.postponedCompactionWindow)),
    ...options(agent),
    ...messaging,
    ...systemPromptArgs(agent.cli, systemPrompt),
    ...(resumedThread && agent.cli === 'codex' ? codexResumeOptions : []),
    ...(resumedThread ? [resumeFlags[agent.cli], resumedThread] : []),
  ]
}

export function matchesCommand(agent: Target, launchedArgs: string[]) {
  const args = splitSystemPromptArgs(launchedArgs).otherArgs
  const launchedCompaction = args.includes(compactionFlag)
    ? args[args.indexOf(compactionFlag) + 1]
    : undefined
  const expected = launchCommand(agent, launchedCompaction)
  if (agent.cli === 'agy' && (args[0] === 'env' || agent.compactionPostponed)) {
    const windows = agent.compactionPostponed
      ? postponedCompactionWindows
      : agyStandardCompactionWindows
    const override = args[1]
    if (!override || !windows.some((tokens) => agyCompactionOverride(tokens) === override))
      return false
    expected.unshift('env', override)
  }
  if (agent.cli === 'agy' && args[expected.length + 1] === legacyAgyTitleOptions[1])
    expected.push(...legacyAgyTitleOptions)
  else if (agent.cli === 'agy' && args[expected.length + 1] === agyTitleOptions()[1])
    expected.push(...agyTitleOptions())
  else expected.push(...options(agent))
  const messaging =
    agent.cli === 'agy' && args[expected.length + 1] === legacyPluginDir(agent.id)
      ? ['--add-dir', legacyPluginDir(agent.id)]
      : messagingOptions(agent)
  if (messaging.every((arg, i) => args[expected.length + i] === arg)) expected.push(...messaging)
  if (agent.cli === 'codex' && args.length === expected.length + codexResumeOptions.length + 2)
    expected.push(...codexResumeOptions)
  const extra = args.slice(expected.length)
  const resume =
    extra.length === 2 && extra[0] === resumeFlags[agent.cli] && uuidPattern.test(extra[1])
  return expected.every((arg, i) => args[i] === arg) && (!extra.length || resume)
}
