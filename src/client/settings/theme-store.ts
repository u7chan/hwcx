import { signal } from 'hono/jsx/signal'
import { readStorage, writeStorage } from '../storage'

export const themes = [
  ['light', 'ライト'],
  ['dark', 'ダーク'],
  ['auto', '自動'],
] as const

export const palettes = [
  ['standard', '標準'],
  ['github', 'GitHub'],
  ['one', 'One Dark'],
  ['dracula', 'Dracula'],
  ['tokyo-night', 'Tokyo Night'],
  ['catppuccin', 'Catppuccin'],
] as const

type Theme = (typeof themes)[number][0]
export type Palette = (typeof palettes)[number][0]

export const theme = signal<Theme>(
  themes.find(([value]) => value === readStorage('theme'))?.[0] ?? 'auto',
)

export const palette = signal<Palette>(
  palettes.find(([value]) => value === readStorage('palette'))?.[0] ?? 'standard',
)

function applyTheme() {
  const root = document.documentElement
  root.dataset.theme = theme.value
  root.dataset.palette = palette.value
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', getComputedStyle(root).backgroundColor)
}

export function shownBrightness(): 'light' | 'dark' {
  if (theme.value !== 'auto') return theme.value
  return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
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

export function setPalette(value: Palette) {
  palette.value = value
  writeStorage('palette', value === 'standard' ? '' : value)
  applyTheme()
}
