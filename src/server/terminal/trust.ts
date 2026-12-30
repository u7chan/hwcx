import type { Provider } from '../../shared/project'
import type { Target } from '../projects/agents'
import { repositoryRoot } from '../projects/repositories'
import { providers } from '../providers/providers'

const trustPromptLines = 20

function bottomOfScreen(screen: string) {
  return screen.trimEnd().split('\n').slice(-trustPromptLines).join('\n')
}

export function showsTrustPrompt(cli: Provider, screen: string) {
  return providers[cli].trustPrompt.question.test(bottomOfScreen(screen))
}

export function asksRepositoryTrust(cli: Provider, screen: string) {
  return !!providers[cli].trustPrompt.question.exec(bottomOfScreen(screen))?.groups?.repository
}

export function selectsTrust(cli: Provider, screen: string) {
  return providers[cli].trustPrompt.accept.test(bottomOfScreen(screen))
}

export function folderAwaitingTrust({ cli, cwd }: Target, screen: string) {
  if (!showsTrustPrompt(cli, screen)) return
  return asksRepositoryTrust(cli, screen) ? (repositoryRoot(cwd) ?? cwd) : cwd
}
