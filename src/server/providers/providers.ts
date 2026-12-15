import { providerLabels, type Provider } from '../../shared/project'
import type { ContextUsage } from '../conversation/context'
import type { Message } from '../conversation/history'
import type { ThreadSummary } from '../conversation/threads'
import { agyContext, agySession, listAgyThreads, readAgyHistory } from './agy'
import { claudeSession, listClaudeThreads, readClaudeHistory } from './claude'
import {
  listCodexThreads,
  readCodexHistory,
  resumableCodexThread,
  threadPrefixFromTitle,
} from './codex'

type TerminalInfo = { pid: number; title: string }
type History = { messages: Message[]; context: ContextUsage | null; modelId: string | null }

type Definition = {
  statusApp: string
  tuiNotice: string
  newConversationCommand: string
  allowsSlashCommandsFromGui: boolean
  startsConversationFromGui: boolean
  session(info: TerminalInfo, cwd: string): Promise<string | undefined> | string | undefined
  context?(title: string, threadPrefix: string): ContextUsage | null
  listThreads(cwd: string): Promise<ThreadSummary[]>
  readHistory(threadPrefix: string, cwd: string, active: boolean): Promise<History | null>
  resumableThread(threadPrefix: string, cwd: string): Promise<string | undefined>
}

export const providers: Record<Provider, Definition> = {
  codex: {
    statusApp: 'codex',
    tuiNotice: `TUIで${providerLabels.codex}を開き、確認を済ませてください。`,
    newConversationCommand: '/clear',
    allowsSlashCommandsFromGui: true,
    startsConversationFromGui: false,
    session: (info) => threadPrefixFromTitle(info.title),
    listThreads: listCodexThreads,
    readHistory: readCodexHistory,
    resumableThread: resumableCodexThread,
  },
  claude: {
    statusApp: 'claude-code',
    tuiNotice: `TUIで${providerLabels.claude}を開き、確認を済ませてください。`,
    newConversationCommand: '/clear',
    allowsSlashCommandsFromGui: true,
    startsConversationFromGui: false,
    session: (info, cwd) => claudeSession(info.pid, cwd),
    listThreads: listClaudeThreads,
    readHistory: readClaudeHistory,
    resumableThread: async (id, cwd) =>
      (await readClaudeHistory(id, cwd)).messages.length ? id : undefined,
  },
  agy: {
    statusApp: 'antigravity',
    tuiNotice: `TUIで${providerLabels.agy}の会話を開始してください。`,
    newConversationCommand: '/new',
    allowsSlashCommandsFromGui: false,
    startsConversationFromGui: true,
    session: (info, cwd) => agySession(info.pid, cwd),
    context: agyContext,
    listThreads: listAgyThreads,
    readHistory: async (id) => ({
      messages: await readAgyHistory(id),
      context: null,
      modelId: null,
    }),
    resumableThread: async (id) => ((await readAgyHistory(id)).length ? id : undefined),
  },
}
