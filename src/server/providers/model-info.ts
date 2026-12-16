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

export function parseModelInfo(cli: Provider, screen: string) {
  const footer = screen
    .trimEnd()
    .split('\n')
    .slice(-3)
    .map((line) => line.trim())
    .reverse()
  for (const line of footer) {
    const match = patterns[cli].exec(line)
    if (!match) continue
    const model = match[1]
    const slug = model.toLowerCase().replace(/ +/g, '-')
    const id = cli === 'claude' ? 'claude-' + slug.replaceAll('.', '-') : slug
    const permissionMode = parsePermissionMode(cli, footer)
    return {
      model,
      id,
      effort: match[2].toLowerCase(),
      ...(permissionMode ? { permissionMode } : {}),
    }
  }
  return null
}

export async function readModelInfo(cli: Provider, address: string) {
  const result = await Bun.$`hc read ${address}`.quiet().nothrow()
  return result.exitCode === 0 ? parseModelInfo(cli, result.text()) : null
}
