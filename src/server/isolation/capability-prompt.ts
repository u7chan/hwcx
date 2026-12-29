import type { GivenTools, Isolation } from '../../shared/isolation'
import { readSystemPromptSettings } from '../system-prompt/system-prompt'

const maxLineLength = 200
const maxDescriptionsLength = 2000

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
  let remaining = maxDescriptionsLength
  return tools.flatMap(({ server, tools: names, descriptions = {} }) =>
    names.map((name) => {
      const line = `  - \`${shortLine(name)}\`（${shortLine(server)}）`
      const description = Object.hasOwn(descriptions, name) ? descriptions[name]! : ''
      if (!description || description.length > remaining) return line
      remaining -= description.length
      return `${line}: ${description}`
    }),
  )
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
