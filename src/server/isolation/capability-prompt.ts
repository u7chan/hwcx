import type { GivenTools, Isolation } from '../../shared/isolation'
import { readSystemPromptSettings } from '../system-prompt/system-prompt'

const maxLineLength = 200
const maxDescriptionsLength = 2000
const maxNameBytes = 6000

const browserPrompt =
  '- ブラウザー: 成果物を作ったら、完成を報告する前に、必ず `playwright-cli` で表示と動作を確認し、問題があれば直してください'
const toolsHeading =
  '- MCP のツール（利用者がこの作業のために選んだもの。説明は MCP の提供元によるもの）'

export function shortLine(text: string) {
  const characters = [
    ...text
      .toWellFormed()
      .replace(/[\s\p{Cc}]+/gu, ' ')
      .trim(),
  ]
  if (characters.length <= maxLineLength) return characters.join('')
  return characters.slice(0, maxLineLength - 1).join('') + '…'
}

function toolLines(tools: GivenTools[]) {
  let descriptionsLeft = maxDescriptionsLength
  let nameBytesLeft = maxNameBytes
  let omitted = 0
  const lines = tools.flatMap(({ server, tools: names, descriptions = {} }) =>
    names.flatMap((name) => {
      const line = `  - \`${shortLine(name)}\`（${shortLine(server)}）`
      const bytes = Buffer.byteLength(line)
      if (bytes > nameBytesLeft) {
        omitted += 1
        return []
      }
      nameBytesLeft -= bytes
      const description = Object.hasOwn(descriptions, name) ? descriptions[name]! : ''
      if (!description || description.length > descriptionsLeft) return line
      descriptionsLeft -= description.length
      return `${line}: ${description}`
    }),
  )
  return omitted
    ? [...lines, `  - ほか ${omitted} 件（MCP のツール一覧で確認してください）`]
    : lines
}

export function capabilityPrompt({
  tools = [],
  browserDisabled,
}: Pick<Isolation, 'tools' | 'browserDisabled'>) {
  const lines = [
    ...(browserDisabled ? [] : [browserPrompt]),
    ...(tools.length ? [toolsHeading, ...toolLines(tools)] : []),
  ]
  return lines.length ? ['隔離環境で使えるもの:', ...lines].join('\n') : ''
}

export function isolatedSystemPrompt(dir: string, isolation: Isolation) {
  return [readSystemPromptSettings(dir).text, capabilityPrompt(isolation)]
    .filter(Boolean)
    .join('\n\n')
}
