import type { Target } from '../projects/agents'
import { readHomeJson } from '../isolation/home-files'
import { agyModelId } from './agy'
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
  codex: /^(ask for approval|approve for me|full access|read only|custom permissions)$/i,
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

function codexStatusItems(footer: string[]) {
  const blank = footer.indexOf('')
  const statusLines = blank === -1 ? footer : footer.slice(0, blank)
  return statusLines.flatMap((line) => line.split(' · ')).map((item) => item.trim())
}

function parseCodexPermissionMode(footer: string[]) {
  const modes = codexStatusItems(footer)
    .filter((item) => permissionModePatterns.codex.test(item))
    .map((item) => permissionModeLabels[item.toLowerCase()])
  return new Set(modes).size === 1 ? modes[0] : undefined
}

function parsePermissionMode(cli: Provider, footer: string[]) {
  if (cli === 'codex') return parseCodexPermissionMode(footer)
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

type ModelInfo = {
  id: string
  model: string
  effort?: string
  permissionMode?: keyof typeof permissionLabels
}

export type ScreenSettings = {
  permissionMode?: keyof typeof permissionLabels
  selection?: { id: string; effort: string }
}

function codexModelOnScreen(footer: string[]) {
  const shown = codexStatusItems(footer).flatMap((item) => {
    const match = patterns.codex.exec(item)
    if (!match) return []
    return { id: match[1]!.toLowerCase().replaceAll(' ', '-'), effort: match[2]!.toLowerCase() }
  })
  const [onScreen, ...others] = shown
  return others.every((other) => Bun.deepEquals(other, onScreen)) ? onScreen : undefined
}

function footerLines(screen: string) {
  return screen
    .trimEnd()
    .split('\n')
    .slice(-3)
    .map((line) => line.trim())
    .reverse()
}

export function parseScreenSettings(cli: Provider, screen: string): ScreenSettings {
  const footer = footerLines(screen)
  return {
    permissionMode: parsePermissionMode(cli, footer),
    selection: cli === 'codex' ? codexModelOnScreen(footer) : undefined,
  }
}

export function parseModelInfo(
  cli: Provider,
  screen: string,
  selection?: Selection,
): ModelInfo | null {
  const footer = footerLines(screen)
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
    const id = codex?.model ?? agyModelId(cli === 'claude' ? 'claude ' + model : model)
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
