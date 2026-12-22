import { computed, signal } from 'hono/jsx/signal'
import { readStorage, writeStorage } from '../storage'

export const defaultTitle = 'HWCX'
export const maxTitleLength = 30

export const customTitle = signal(readStorage('title'))
export const appTitle = computed(() => customTitle.value.trim() || defaultTitle)

export function applyTitle() {
  document.title = appTitle.value
}

export function setCustomTitle(title: string) {
  customTitle.value = title
  writeStorage('title', title.trim())
  applyTitle()
}
