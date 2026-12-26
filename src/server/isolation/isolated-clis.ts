import { isIsolatedProvider, type IsolatedProvider } from '../../shared/isolation'
import type { Provider } from '../../shared/project'
import { agyCli } from './agy-cli'
import { claudeCli } from './claude-cli'
import { codexCli } from './codex-cli'
import type { IsolatedCli } from './isolated-cli'

const isolatedClis: Record<IsolatedProvider, IsolatedCli> = {
  claude: claudeCli,
  agy: agyCli,
  codex: codexCli,
}

export function isolatedCli(cli: Provider) {
  if (!isIsolatedProvider(cli)) throw new Error('Unsupported isolated CLI')
  return isolatedClis[cli]
}
