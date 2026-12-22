import {
  defaultAppSettings,
  maxTitleLength,
  usageDisplays,
  type AppSettings,
} from '../../shared/app-settings'
import { readSettings, writeSettings } from '../settings'

const settingsFile = (dir: string) => dir + '/settings.json'

export function readAppSettings(dir: string): AppSettings {
  return { ...defaultAppSettings, ...readSettings<Partial<AppSettings>>(settingsFile(dir), {}) }
}

export function changeAppSettings(dir: string, changes: Partial<AppSettings>) {
  const settings = { ...readAppSettings(dir), ...changes }
  writeSettings(settingsFile(dir), settings)
  return settings
}

function isValidSetting(key: string, value: unknown) {
  if (!Object.hasOwn(defaultAppSettings, key)) return false
  if (key === 'usageDisplay') return usageDisplays.some((display) => display === value)
  if (key === 'title') return typeof value === 'string' && value.length <= maxTitleLength
  return typeof value === 'boolean'
}

export function areAppSettingsChanges(body: unknown): body is Partial<AppSettings> {
  return (
    typeof body === 'object' &&
    body !== null &&
    Object.entries(body).every(([key, value]) => isValidSetting(key, value))
  )
}
