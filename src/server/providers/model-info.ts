import type { Target } from '../projects/agents'
import { readHomeJson } from '../isolation/home-files'
import { claudeHomeOf } from './claude'
import { uuidPattern } from '../uuid'
import type { Provider, permissionLabels } from '../../shared/project'

const patterns = {
  claude: /^((?:Haiku|Sonnet|Opus|Fable) [\d.]+) (low|medium|high|xhigh|max)\s*(?:│|\||$)/i,
  codex:
    /^((?:gpt|codex|o\d)[\w.-]*(?: [\w.-]+)*?) (none|minimal|low|medium|high|xhigh|max|ultra|persistent)\s*(?:·|$)/i,
  agy: /(?:^|·\s+)((?:Gemini|Claude|GPT)[\w. -]{1,48}?)\s+·\s+(low|medium|high|xhigh|max)$/i,
}

const permissionModePatterns = {
  claude: /^\W*(manual|accept edits|plan|auto|bypass permissions)(?: mode)? on\b/i,
  codex: / · (ask for approval|approve for me|full access|read only|custom permissions)(?: ·|$)/i,
  agy: /(?:^|\s)(accept-edits|auto|plan) · /i,
}

const permissionModeLabels: Record<string, keyof typeof permissionLabels> = {
  manual: 'ask',
  'ask for approval': 'ask',
  'accept edits': 'edits',
  'accept-edits': 'edits',
  plan: 'plan',
  auto: 'auto',
  'approve for me': 'auto',
  'bypass permissions': 'bypass',
  'full access': 'bypass',
  'read only': 'read-only',
  'custom permissions': 'custom',
}

function parsePermissionMode(cli: Provider, footer: string[]) {
  for (const line of footer) {
    const phrase = permissionModePatterns[cli].exec(line)?.[1]
    if (phrase) return permissionModeLabels[phrase.toLowerCase()]
  }
}

type Selection = Pick<Target, 'model' | 'effort'> & { displayName?: string }

export function claudeSelection(
  agent: Selection,
  saved?: { model: string; effort?: string | number; initial: boolean } | null,
) {
  if (!saved || typeof saved.model !== 'string' || !saved.model) return agent
  return {
    model: saved.model,
    effort: saved.initial ? agent.effort : saved.effort == null ? undefined : String(saved.effort),
  }
}

export function parseModelInfo(cli: Provider, screen: string, selection?: Selection) {
  const footer = screen
    .trimEnd()
    .split('\n')
    .slice(-3)
    .map((line) => line.trim())
    .reverse()
  const permissionMode = parsePermissionMode(cli, footer)
  if (cli === 'agy' && selection?.displayName && selection.model)
    return {
      id: selection.model,
      model: selection.displayName,
      effort: selection.effort,
      permissionMode,
    }
  if (cli === 'claude' && selection?.model) {
    const id = selection.model
    const model = id
      .replace(/^claude-/, '')
      .replace(/-\d{8}$/, '')
      .replace(
        /^([a-z]+)-(\d+)(?:-(\d+))?/,
        (_, name, major, minor) => name + ' ' + major + (minor ? '.' + minor : ''),
      )
      .replace(/^./, (c) => c.toUpperCase())
    return { id, model, effort: selection.effort, permissionMode }
  }
  const codex = cli === 'codex' ? selection : undefined
  for (const line of footer) {
    const match = patterns[cli].exec(line)
    if (!match) continue
    if (codex?.model && codex.model.toLowerCase() !== match[1].toLowerCase()) continue
    const model = codex?.model ?? match[1]
    const slug = model.toLowerCase().replace(/ +/g, '-')
    const id = cli === 'claude' ? 'claude-' + slug.replaceAll('.', '-') : (codex?.model ?? slug)
    return {
      model,
      id,
      effort: codex?.effort ?? match[2].toLowerCase(),
      ...(permissionMode ? { permissionMode } : {}),
    }
  }
  if (codex?.model)
    return { id: codex.model, model: codex.model, effort: codex.effort, permissionMode }
  return null
}

export async function readModelSources(agent: Target, address: string | undefined, thread: string) {
  const [result, saved] = await Promise.all([
    address ? Bun.$`hc read ${address}`.quiet().nothrow() : null,
    agent.cli === 'claude' && uuidPattern.test(thread)
      ? readHomeJson(claudeHomeOf(agent).contextDir + '/' + thread + '.model.json')
      : null,
  ])
  return {
    screen: result?.exitCode === 0 ? result.text() : '',
    selection: agent.cli === 'claude' ? claudeSelection(agent, saved) : agent,
  }
}
