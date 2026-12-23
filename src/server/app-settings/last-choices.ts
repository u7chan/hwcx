import type { LastChoices } from '../../shared/app-settings'
import { providerLabels } from '../../shared/project'
import { readSettings, writeSettings } from '../settings'

const choicesFile = (dir: string) => dir + '/last-choices.json'
const maxChoiceLength = 4096
const sharedKeys = [
  'add-agent-after-removal',
  'delegation-prompt',
  'delegation-timing',
  'delegation-trigger',
  'project-folder',
]
const provider = `(${Object.keys(providerLabels).join('|')})`
const projectKeyPattern = new RegExp(
  `^(provider|worktree-mode|(model|permission|skills|compaction|remote-mcp):${provider}|effort:${provider}:.{0,200})$`,
)

export function readLastChoices(dir: string): LastChoices {
  return readSettings(choicesFile(dir), {})
}

export function isLastChoice(
  key: unknown,
  value: unknown,
  isRegistered: (projectId: string) => boolean,
) {
  if (typeof key !== 'string' || typeof value !== 'string' || value.length > maxChoiceLength)
    return false
  if (sharedKeys.includes(key)) return true
  const separator = key.indexOf(':')
  return isRegistered(key.slice(0, separator)) && projectKeyPattern.test(key.slice(separator + 1))
}

export function saveLastChoice(dir: string, key: string, value: string) {
  const { [key]: _replaced, ...others } = readLastChoices(dir)
  writeSettings(choicesFile(dir), value ? { ...others, [key]: value } : others)
}

export function forgetProjectChoices(dir: string, projectId: string) {
  const choices = Object.entries(readLastChoices(dir))
  const remaining = choices.filter(([key]) => !key.startsWith(projectId + ':'))
  if (remaining.length < choices.length)
    writeSettings(choicesFile(dir), Object.fromEntries(remaining))
}
