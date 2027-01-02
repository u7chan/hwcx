import type { Capabilities } from '../../shared/capabilities'
import type { SlashItem } from '../../shared/slash-items'
import { readAgySlashItems } from './agy-slash-items'
import { readClaudeSlashItems } from './claude-slash-items'
import { readCodexSlashItems } from './codex-slash-items'
import { providerLabels, type Provider } from '../../shared/project'
import type { ContextUsage } from '../conversation/context'
import type { Message } from '../conversation/history'
import type { ThreadSummary } from '../conversation/threads'
import type { Target } from '../projects/agents'
import {
  agyCapabilities,
  agyContext,
  agyModel,
  agySession,
  agySessionFromTitle,
  agyTitle,
  applyAgyStops,
  isolatedAgyHome,
  listAgyThreads,
  listIsolatedAgyThreads,
  readAgyHistory,
  recordAgyStop,
  userAgyHome,
  type AgyHome,
} from './agy'
import {
  claudeCacheExpiry,
  claudeCapabilities,
  claudeHomeOf,
  claudeTitle,
  claudeReturnedPrompt,
  claudeRunsOnlyBackgroundTasks,
  claudeSession,
  claudeSystemPrompt,
  claudeTurnTimes,
  listClaudeThreads,
  onlyClaudeSession,
  readClaudeHistory,
  userClaudeHome,
  type ClaudeHome,
} from './claude'
import { copyClaudeProjectThread, listClaudeProjectThreads } from './claude-project-threads'
import {
  codexCapabilities,
  codexSystemPrompt,
  isolatedCodexHome,
  listCodexThreads,
  promptedCodexThread,
  readCodexHistory,
  resumableCodexThread,
  threadPrefixFromTitle,
  type CodexHome,
} from './codex'

type TerminalInfo = { pid: number; title: string }
type History = {
  sessionId?: string
  messages: Message[]
  context: ContextUsage | null
  modelId: string | null
  cacheExpiresAt?: number | null
  selection?: { model?: string; effort?: string }
}

type HistoryOwner = Pick<Target, 'cwd' | 'remoteMcpServers' | 'isolation'>

type Definition = {
  statusApp: string
  tuiNotice: string
  trustPrompt: { question: RegExp; accept: RegExp }
  newConversationCommand: string
  allowsSlashCommandsFromGui: boolean
  startsConversationFromGui: boolean
  sendsToUnknownConversation: boolean
  sendQueuedNowKey?: string
  returnsQueuedTextOnInterrupt: boolean
  returnedPrompt?(screen: string, messages: Message[]): string | undefined
  stopLog?: {
    record(dir: string, threadPrefix: string, timeMs: number): Promise<void>
    apply(dir: string, threadPrefix: string, messages: Message[]): Promise<void>
  }
  session(info: TerminalInfo, cwd: string): Promise<string | undefined> | string | undefined
  runsOnlyBackgroundTasks?(statusMessage: string): boolean
  turnTimes?(
    threadPrefix: string,
    cwd: string,
  ): Promise<{ promptedAtMs?: number; repliedAtMs?: number } | undefined>
  modelFromTitle?(title: string, threadPrefix: string): ReturnType<typeof agyModel>
  context?(title: string, threadPrefix: string): ContextUsage | null
  cacheExpiry?(threadPrefix: string, cwd: string): Promise<number | null>
  title?(threadPrefix: string, cwd: string): Promise<string | null>
  recordedSystemPrompt?(threadPrefix: string, cwd: string): Promise<string | undefined>
  recordedCapabilities(threadPrefix: string, agent: HistoryOwner): Promise<Capabilities | undefined>
  readSlashItems?(cwd: string, dir: string): Promise<SlashItem[]>
  listThreads(cwd: string): Promise<ThreadSummary[]>
  projectThreads?: {
    list(cwd: string): Promise<ThreadSummary[]>
    copy(id: string, cwd: string): Promise<string | undefined>
  }
  readHistory(
    threadPrefix: string,
    agent: HistoryOwner,
    active: boolean,
    terminalContext?: ContextUsage | null,
  ): Promise<History | null>
  resumableThread(threadPrefix: string, cwd: string): Promise<string | undefined>
  prompted?(threadPrefix: string, cwd: string): Promise<boolean>
}

function givenMcpServers({ remoteMcpServers = [], isolation }: HistoryOwner) {
  return [
    ...remoteMcpServers.map(({ name }) => name),
    ...(isolation?.tools ?? []).map(({ server }) => server),
  ]
}

function claudeDefinition(
  home: ClaudeHome,
  session: Definition['session'],
  projectThreads?: Definition['projectThreads'],
): Definition {
  return {
    statusApp: 'claude-code',
    tuiNotice: `TUIで${providerLabels.claude}を開き、確認を済ませてください`,
    trustPrompt: {
      question: /^ *Trust this (?:folder|(?<repository>repository))\? *$/m,
      accept: /^ *❯ Yes, I trust this (?:folder|repository) *$/m,
    },
    newConversationCommand: '/clear',
    allowsSlashCommandsFromGui: true,
    startsConversationFromGui: false,
    sendsToUnknownConversation: false,
    sendQueuedNowKey: 'ctrl+enter',
    returnsQueuedTextOnInterrupt: false,
    returnedPrompt: claudeReturnedPrompt,
    session,
    runsOnlyBackgroundTasks: claudeRunsOnlyBackgroundTasks,
    turnTimes: (id, cwd) => claudeTurnTimes(id, cwd, home),
    cacheExpiry: (id, cwd) => claudeCacheExpiry(id, cwd, home),
    title: (id, cwd) => claudeTitle(id, cwd, home),
    recordedSystemPrompt: (id, cwd) => claudeSystemPrompt(id, cwd, home),
    recordedCapabilities: (id, agent) =>
      claudeCapabilities(id, agent.cwd, givenMcpServers(agent), home),
    listThreads: (cwd) => listClaudeThreads(cwd, home),
    projectThreads,
    readHistory: (id, agent) => readClaudeHistory(id, agent.cwd, givenMcpServers(agent), home),
    resumableThread: async (id, cwd) =>
      (await readClaudeHistory(id, cwd, undefined, home)).messages.length ? id : undefined,
    prompted: async (id, cwd) => !!(await claudeTurnTimes(id, cwd, home))?.promptedAtMs,
  }
}

function agyDefinition(
  home: AgyHome,
  session: Definition['session'],
  listThreads: Definition['listThreads'],
): Definition {
  return {
    statusApp: 'antigravity',
    tuiNotice: `TUIで${providerLabels.agy}を開き、確認を済ませてください`,
    trustPrompt: {
      question: /^ *Do you trust the contents of this project\? *$/m,
      accept: /^ *> Yes, I trust this folder *$/m,
    },
    newConversationCommand: '/new',
    allowsSlashCommandsFromGui: false,
    startsConversationFromGui: true,
    sendsToUnknownConversation: false,
    sendQueuedNowKey: 'enter',
    returnsQueuedTextOnInterrupt: true,
    stopLog: { record: recordAgyStop, apply: applyAgyStops },
    session,
    context: agyContext,
    modelFromTitle: agyModel,
    title: (id) => agyTitle(id, home),
    recordedCapabilities: (id, { cwd }) => agyCapabilities(id, cwd, home),
    listThreads,
    readHistory: (id, _agent, _active, context) => readAgyHistory(id, context, home),
    resumableThread: async (id) =>
      (await readAgyHistory(id, null, home)).messages.length ? id : undefined,
    prompted: async (id) =>
      (await readAgyHistory(id, null, home)).messages.some(({ role }) => role === 'user'),
  }
}

const codexDefinition: Definition = {
  statusApp: 'codex',
  tuiNotice: `TUIで${providerLabels.codex}を開き、確認を済ませてください`,
  trustPrompt: {
    question:
      /^ *Folder access *$(?:[^]*?(?<repository>Trusting\s+will\s+apply\s+to\s+the\s+repository\s+root))?/m,
    accept: /^ *› 1\. Trust and continue *$/m,
  },
  newConversationCommand: '/clear',
  allowsSlashCommandsFromGui: true,
  startsConversationFromGui: false,
  sendsToUnknownConversation: true,
  returnsQueuedTextOnInterrupt: false,
  session: (info) => threadPrefixFromTitle(info.title),
  listThreads: (cwd) => listCodexThreads(cwd),
  readHistory: (id, { cwd }, active) => readCodexHistory(id, cwd, active),
  resumableThread: resumableCodexThread,
  recordedSystemPrompt: codexSystemPrompt,
  recordedCapabilities: (id, agent) => codexCapabilities(id, agent.cwd, givenMcpServers(agent)),
}

function isolatedCodexDefinition(home: CodexHome): Definition {
  return {
    ...codexDefinition,
    listThreads: (cwd) => listCodexThreads(cwd, home),
    readHistory: (id, { cwd }, active) => readCodexHistory(id, cwd, active, home),
    resumableThread: (id) => promptedCodexThread(id, home),
    prompted: async (id) => !!(await promptedCodexThread(id, home)),
    recordedCapabilities: (id, agent) =>
      codexCapabilities(id, agent.cwd, givenMcpServers(agent), home),
  }
}

export const providers: Record<Provider, Definition> = {
  codex: { ...codexDefinition, readSlashItems: (cwd) => readCodexSlashItems(cwd) },
  claude: {
    ...claudeDefinition(userClaudeHome, (info, cwd) => claudeSession(info.pid, cwd), {
      list: listClaudeProjectThreads,
      copy: copyClaudeProjectThread,
    }),
    readSlashItems: readClaudeSlashItems,
  },
  agy: {
    ...agyDefinition(userAgyHome, (info, cwd) => agySession(info.pid, cwd), listAgyThreads),
    readSlashItems: (cwd, dir) => readAgySlashItems(cwd, dir),
  },
}

export function providerOf({ id, cli, isolation }: Pick<Target, 'id' | 'cli' | 'isolation'>) {
  if (!isolation) return providers[cli]
  if (cli === 'codex') return isolatedCodexDefinition(isolatedCodexHome({ isolation }))
  if (cli === 'agy') {
    const home = isolatedAgyHome({ id, isolation })
    return agyDefinition(
      home,
      ({ title }) => agySessionFromTitle(title),
      () => listIsolatedAgyThreads(home),
    )
  }
  const home = claudeHomeOf({ isolation })
  return claudeDefinition(home, (_info, cwd) => onlyClaudeSession(home, cwd))
}
