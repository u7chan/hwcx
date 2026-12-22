import { maxSystemPromptLength, type SystemPromptOutdated } from '../../shared/system-prompt'
import type { Provider } from '../../shared/project'
import { authDir } from '../auth/credentials'
import { readSettings, writeSettings } from '../settings'

const openingTag = '<hwcx-system-prompt>\n'
const closingTag = '\n</hwcx-system-prompt>'
const claudeFlag = '--append-system-prompt='
const codexSetting = 'developer_instructions='

const settingsFile = (dir: string) => dir + '/system-prompt.json'

export function readSystemPrompt(dir = authDir) {
  return readSettings<string>(settingsFile(dir), '')
}

export function writeSystemPrompt(dir: string, text: string) {
  writeSettings(settingsFile(dir), text)
}

export function normalizeSystemPrompt(value: unknown) {
  if (typeof value !== 'string') return
  const text = value.replaceAll('\r\n', '\n').trim().toWellFormed()
  if (text.length <= maxSystemPromptLength && !/[^\P{Cc}\n\t]/u.test(text)) return text
}

export function taggedSystemPrompt(text: string) {
  return text && openingTag + text + closingTag
}

export function untaggedSystemPrompt(content: string) {
  const start = content.indexOf(openingTag)
  const end = content.lastIndexOf(closingTag)
  if (start >= 0 && end > start) return content.slice(start + openingTag.length, end)
}

export function systemPromptArgs(cli: Provider, text: string) {
  if (!text || cli === 'agy') return []
  const tagged = taggedSystemPrompt(text)
  return cli === 'claude' ? [claudeFlag + tagged] : ['-c', codexSetting + JSON.stringify(tagged)]
}

export function splitSystemPromptArgs(args: string[]) {
  const index = args.findIndex(
    (arg, i) =>
      arg.startsWith(claudeFlag) || (arg.startsWith(codexSetting) && args[i - 1] === '-c'),
  )
  const arg = args[index]
  if (!arg) return { launchedPrompt: '', otherArgs: args }
  const isCodex = arg.startsWith(codexSetting)
  const tagged = isCodex
    ? String(JSON.parse(arg.slice(codexSetting.length)))
    : arg.slice(claudeFlag.length)
  return {
    launchedPrompt: untaggedSystemPrompt(tagged) ?? '',
    otherArgs: args.toSpliced(isCodex ? index - 1 : index, isCodex ? 2 : 1),
  }
}

export function systemPromptOutdated(
  current: string,
  launched: string,
  recorded: string | undefined,
): SystemPromptOutdated | undefined {
  if ((recorded ?? launched) === current) return
  return launched === current ? 'conversation' : 'terminal'
}
