import type { Provider } from './project'

export function isShellCommand(provider: Provider, text: string) {
  return provider !== 'agy' && text.startsWith('!')
}
