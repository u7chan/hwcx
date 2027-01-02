import type { SlashItem } from '../../shared/slash-items'
import { completeRecords } from './records'

const initializeOnlyCommand = [
  'claude',
  '-p',
  '--verbose',
  '--input-format',
  'stream-json',
  '--output-format',
  'stream-json',
  '--no-session-persistence',
  '--tools',
  '',
  '--strict-mcp-config',
  '--settings',
  JSON.stringify({ disableAllHooks: true }),
]
const initializeRequest =
  JSON.stringify({
    type: 'control_request',
    request_id: 'slash-items',
    request: { subtype: 'initialize' },
  }) + '\n'

const builtinsUsableFromGui = [
  'batch',
  'claude-api',
  'code-review',
  'context',
  'dataviz',
  'debug',
  'fewer-permission-prompts',
  'init',
  'loop',
  'run',
  'run-skill-generator',
  'schedule',
  'security-review',
  'simplify',
  'update-config',
  'verify',
]

type ClaudeCommand = {
  name: string
  description?: string
  descriptionEnding?: string
  menuDescription?: string
  builtin?: boolean
}

function withoutEnding(text: string, ending: string) {
  return ending && text.endsWith(ending) ? text.slice(0, -ending.length) : text
}

export function claudeSlashItems(output: string): SlashItem[] {
  for (const { type, response } of completeRecords(output)) {
    if (type !== 'control_response' || response?.request_id !== 'slash-items') continue
    const commands: ClaudeCommand[] = response.response.commands
    return commands
      .filter(({ name, builtin }) => !builtin || builtinsUsableFromGui.includes(name))
      .map(({ name, description = '', descriptionEnding = '', menuDescription, builtin }) => ({
        name,
        description: menuDescription ?? withoutEnding(description, descriptionEnding),
        insertText: `/${name} `,
        group: builtin ? 'builtin' : 'skill',
      }))
  }
  throw new Error('Claude Code did not list its commands')
}

export async function readClaudeSlashItems(cwd: string) {
  const proc = Bun.spawn(initializeOnlyCommand, {
    cwd,
    stdin: new Blob([initializeRequest]),
    stdout: 'pipe',
    stderr: 'ignore',
    timeout: 10_000,
    killSignal: 'SIGKILL',
  })
  return claudeSlashItems(await new Response(proc.stdout).text())
}
