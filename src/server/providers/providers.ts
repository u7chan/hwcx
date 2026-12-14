import { providerLabels, type Provider } from '../../shared/project'
import type { ContextUsage } from '../conversation/context'
import type { Message } from '../conversation/history'
import { agyContext, agySession, listAgyThreads, readAgyHistory } from './agy'
import { claudeSession, listClaudeThreads, readClaudeHistory } from './claude'
import { listCodexThreads, readCodexHistory, threadPrefix } from './codex'

type TerminalInfo = { pid: number; title: string }
type History = { messages: Message[]; context: ContextUsage | null; modelId: string | null }

type Definition = {
  // The app name herdr reports in a terminal's status.
  app: string
  tuiNotice: string
  // The slash command that starts a new conversation.
  newCommand: string
  // Whether other slash commands may be sent from the GUI.
  slashCommands: boolean
  session(info: TerminalInfo, cwd: string): Promise<string | undefined> | string | undefined
  context?(title: string, threadPrefix: string): ContextUsage | null
  listThreads(cwd: string): Promise<{ id: string; title: string; updatedAt: number }[]>
  readHistory(threadPrefix: string, cwd: string, active: boolean): Promise<History | null>
}

export const providers: Record<Provider, Definition> = {
  codex: {
    app: 'codex',
    tuiNotice: `TUIで${providerLabels.codex}を開き、確認を済ませてください。`,
    newCommand: '/clear',
    slashCommands: true,
    session: (info) => threadPrefix(info.title),
    listThreads: listCodexThreads,
    readHistory: readCodexHistory,
  },
  claude: {
    app: 'claude-code',
    tuiNotice: `TUIで${providerLabels.claude}を開き、確認を済ませてください。`,
    newCommand: '/clear',
    slashCommands: true,
    session: (info, cwd) => claudeSession(info.pid, cwd),
    listThreads: listClaudeThreads,
    readHistory: readClaudeHistory,
  },
  agy: {
    app: 'antigravity',
    tuiNotice: `TUIで${providerLabels.agy}の会話を開始してください。`,
    newCommand: '/new',
    slashCommands: false,
    session: (info, cwd) => agySession(info.pid, cwd),
    context: agyContext,
    listThreads: listAgyThreads,
    readHistory: async (id) => ({
      messages: await readAgyHistory(id),
      context: null,
      modelId: null,
    }),
  },
}
