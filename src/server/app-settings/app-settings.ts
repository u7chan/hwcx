import {
  agyStandardCompactionWindows,
  defaultAppSettings,
  maxTitleLength,
  postponedCompactionWindows,
  standardCompactionWindows,
  usageDisplays,
  type AppSettings,
} from '../../shared/app-settings'
import { authDir } from '../auth/credentials'
import { readSettings, writeSettings } from '../settings'

const settingsFile = (dir: string) => dir + '/settings.json'

export function readAppSettings(dir = authDir): AppSettings {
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
  if (key === 'standardCompactionWindow')
    return standardCompactionWindows.some((window) => window === value)
  if (key === 'agyStandardCompactionWindow')
    return agyStandardCompactionWindows.some((window) => window === value)
  if (key === 'postponedCompactionWindow' || key === 'agyPostponedCompactionWindow')
    return postponedCompactionWindows.some((window) => window === value)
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
