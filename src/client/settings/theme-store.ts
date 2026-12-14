import { signal } from 'hono/jsx/signal'
import { readStorage, writeStorage } from '../storage'

export const themes = [
  ['light', 'ライト'],
  ['dark', 'ダーク'],
  ['auto', '自動'],
] as const

export type Theme = (typeof themes)[number][0]

export const theme = signal<Theme>(
  themes.find(([value]) => value === readStorage('theme'))?.[0] ?? 'auto',
)

export function applyTheme() {
  const root = document.documentElement
  root.dataset.theme = theme.value
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', getComputedStyle(root).backgroundColor)
}

export function followSystemTheme() {
  applyTheme()
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme)
}

export function setTheme(value: Theme) {
  theme.value = value
  writeStorage('theme', value === 'auto' ? '' : value)
  applyTheme()
}
