import { computed, signal } from 'hono/jsx/signal'
import {
  defaultAppSettings,
  type AppSettings,
  type PostponedCompactionWindow,
  type StandardCompactionWindow,
} from '../../shared/app-settings'
import { codexPostponedCompaction, type Provider } from '../../shared/project'
import { api } from '../api'
import { showMessage } from '../dialog-store'

export const defaultTitle = 'HWCX'

export const appSettings = signal<AppSettings>(defaultAppSettings)
export const showUsage = computed(() => appSettings.value.usageDisplay !== 'hidden')
export const appTitle = computed(() => appSettings.value.title.trim() || defaultTitle)

export const compactionLengths: Record<
  StandardCompactionWindow | PostponedCompactionWindow,
  string
> = {
  400_000: '37万',
  700_000: '67万',
  1_000_000: '97万',
}

export function compactionLengthsText(provider: Provider) {
  if (provider === 'codex')
    return `標準はCodexの設定、長めは約${codexPostponedCompaction.threshold / 10_000}万`
  if (provider === 'agy') {
    const { agyStandardCompactionWindow: standard, agyPostponedCompactionWindow: postponed } =
      appSettings.value
    return `標準は${standard / 10_000}万、長めは${postponed / 10_000}万`
  }
  const { standardCompactionWindow, postponedCompactionWindow } = appSettings.value
  return `標準は約${compactionLengths[standardCompactionWindow]}、長めは約${compactionLengths[postponedCompactionWindow]}`
}

let savedSettings = defaultAppSettings
let unsavedChanges: Partial<AppSettings> = {}
let saving = false

export function applyTitle() {
  document.title = appTitle.value
}

export async function loadAppSettings() {
  try {
    const response = await api.settings.$get()
    if (!response.ok) throw new Error()
    savedSettings = await response.json()
    appSettings.value = savedSettings
  } catch {
    showMessage('設定を読み込めませんでした')
  }
}

export function changeAppSettings(changes: Partial<AppSettings>) {
  appSettings.value = { ...appSettings.value, ...changes }
  unsavedChanges = { ...unsavedChanges, ...changes }
  void saveChanges()
}

async function saveChanges() {
  if (saving) return
  saving = true
  while (Object.keys(unsavedChanges).length) {
    const changes = unsavedChanges
    unsavedChanges = {}
    try {
      const response = await api.settings.$patch({ json: changes })
      if (!response.ok) throw new Error()
      savedSettings = { ...savedSettings, ...changes }
    } catch {
      appSettings.value = { ...savedSettings, ...unsavedChanges }
      showMessage('設定を保存できませんでした')
    }
  }
  saving = false
}
