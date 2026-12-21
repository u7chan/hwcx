import type { Provider } from '../../shared/project'
import { providers } from '../providers/providers'

const trustPromptLines = 20

function bottomOfScreen(screen: string) {
  return screen.trimEnd().split('\n').slice(-trustPromptLines).join('\n')
}

export function showsTrustPrompt(cli: Provider, screen: string) {
  return providers[cli].trustPrompt.question.test(bottomOfScreen(screen))
}

export function selectsTrust(cli: Provider, screen: string) {
  return providers[cli].trustPrompt.accept.test(bottomOfScreen(screen))
}
