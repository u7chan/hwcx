import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { claudeHome } from './cli-homes'

export type ClaudeSettings = Record<string, unknown>

export const claudeSettingsPath = claudeHome + '/settings.json'

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function isNotFound(error: unknown) {
  return (error as NodeJS.ErrnoException | null)?.code === 'ENOENT'
}

export async function readClaudeSettings(settingsPath: string): Promise<{
  settings: ClaudeSettings
  mode: number
}> {
  let raw: string
  let mode = 0o600
  try {
    raw = await readFile(settingsPath, 'utf8')
    mode = (await stat(settingsPath)).mode & 0o777
  } catch (error) {
    if (isNotFound(error)) return { settings: {}, mode }
    throw error
  }
  if (!raw.trim()) return { settings: {}, mode }
  const parsed: unknown = JSON.parse(raw)
  if (!isPlainObject(parsed)) throw new Error('Invalid Claude settings format')
  return { settings: parsed, mode }
}

export async function updateClaudeSettings(
  settingsPath: string,
  change: (settings: ClaudeSettings) => void,
) {
  const { settings, mode } = await readClaudeSettings(settingsPath)
  const before = JSON.stringify(settings)
  change(settings)
  if (JSON.stringify(settings) === before) return
  const dir = dirname(settingsPath)
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const tempPath = join(
    dir,
    `.settings.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`,
  )
  try {
    await writeFile(tempPath, JSON.stringify(settings, null, 2) + '\n', { mode })
    await rename(tempPath, settingsPath)
  } catch (error) {
    await rm(tempPath, { force: true })
    throw error
  }
}

export function saveClaudeCompactionWindow(window: number, settingsPath = claudeSettingsPath) {
  return updateClaudeSettings(settingsPath, (settings) => {
    settings.autoCompactWindow = window
    if (!isPlainObject(settings.modelSettings)) return
    for (const [model, modelSettings] of Object.entries(settings.modelSettings)) {
      if (!isPlainObject(modelSettings) || !('autoCompactWindow' in modelSettings)) continue
      delete modelSettings.autoCompactWindow
      if (!Object.keys(modelSettings).length) delete settings.modelSettings[model]
    }
  })
}
