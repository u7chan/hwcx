import type { Provider } from '../../shared/project'

// Only read the CLI footer. Never forward terminal lines to the client.
const patterns = {
  claude: /^((?:Haiku|Sonnet|Opus|Fable) [\d.]+) (low|medium|high|xhigh|max)\s*(?:│|\||$)/i,
  codex:
    /^((?:gpt|codex|o\d)[\w.-]*) (none|minimal|low|medium|high|xhigh|max|ultra|persistent)\s*(?:·|$)/i,
  agy: /(?:^|·\s+)((?:Gemini|Claude|GPT)[\w. -]{1,48}?)\s+·\s+(low|medium|high|xhigh|max)$/i,
}

export function parseModelInfo(cli: Provider, screen: string) {
  for (const line of screen.trimEnd().split('\n').slice(-3).reverse()) {
    const match = patterns[cli].exec(line.trim())
    if (!match) continue
    const model = match[1]
    const slug = model.toLowerCase().replace(/ +/g, '-')
    const id = cli === 'claude' ? 'claude-' + slug.replaceAll('.', '-') : slug
    return { model, id, effort: match[2].toLowerCase() }
  }
  return null
}

export async function readModelInfo(cli: Provider, address: string) {
  const result = await Bun.$`hc read ${address}`.quiet().nothrow()
  return result.exitCode === 0 ? parseModelInfo(cli, result.text()) : null
}
