import { computed, signal } from 'hono/jsx/signal'
import { defaultAppSettings, type AppSettings } from '../../shared/app-settings'
import { api } from '../api'
import { showMessage } from '../dialog-store'

export const defaultTitle = 'HWCX'

export const appSettings = signal<AppSettings>(defaultAppSettings)
export const showUsage = computed(() => appSettings.value.usageDisplay !== 'hidden')
export const appTitle = computed(() => appSettings.value.title.trim() || defaultTitle)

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
