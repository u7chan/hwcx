import { untracked } from 'hono/jsx/signal'
import {
  loadAccessLogs,
  loadOpenedCall,
  loadOpenedLog,
  openedCallId,
  openedLogId,
} from './access-log-store'
import { loadEnvironment } from '../environment/environment-store'
import { confirmLeaveWhen, finishLeaving } from '../projects/navigation-store'
import {
  discardDelegationPromptChanges,
  hasUnsavedDelegationPrompt,
  loadDelegationPrompts,
  openedDelegationPrompt,
  saveDelegationPrompt,
} from './delegation-prompts-store'
import { loadDockerCache } from './docker-cache-store'
import { openMcp, selectedMcpServer } from './mcp-store'
import { dismissRemoteMcpError, loadRemoteMcp, selectedRemoteMcp } from './remote-mcp-store'
import {
  isolationSettings,
  loadIsolation,
  openChatGptLogin,
  openTokenForm,
} from './isolation-store'
import { loadRuntime } from './runtime-store'
import {
  discardSelfRestartChanges,
  hasUnsavedSelfRestart,
  saveSelfRestart,
} from './self-restart-store'
import {
  leaveSettingsPage,
  parentPage,
  settingsPage,
  stayOnSettingsPage,
  type SettingsPage,
} from './settings-page-store'
import {
  discardSystemPromptChanges,
  hasUnsavedSystemPrompt,
  loadSystemPrompt,
  saveSystemPrompt,
} from './system-prompt-store'
import { loadTempUsage } from './temp-usage-store'

let shownPage: SettingsPage | null = null

function leaveUnavailablePage() {
  shownPage = null
  leaveSettingsPage()
}

const prepare: Partial<Record<SettingsPage, () => void>> = {
  top: () => {
    void loadDockerCache()
    void loadTempUsage()
    void loadIsolation()
  },
  'system-prompt': () => void loadSystemPrompt(),
  environment: () => void loadEnvironment(),
  isolation: () => void loadIsolation(),
  'isolation/token': () => {
    if (isolationSettings.value) openTokenForm()
    else leaveUnavailablePage()
  },
  'isolation/chatgpt': () => void openChatGptLogin(),
  'isolation/log': () => void loadAccessLogs(),
  'isolation/log/detail': () => {
    if (openedLogId.value) void loadOpenedLog()
    else leaveUnavailablePage()
  },
  'isolation/log/detail/call': () => {
    if (openedCallId.value) void loadOpenedCall()
    else leaveUnavailablePage()
  },
  'delegation-prompts': () => void loadDelegationPrompts(),
  'delegation-prompts/edit': () => {
    if (!openedDelegationPrompt.value) leaveUnavailablePage()
  },
  'cli-mcp': openMcp,
  'cli-mcp/tools': () => {
    if (!selectedMcpServer.value) leaveUnavailablePage()
  },
  'registered-mcp': () => void loadRemoteMcp(),
  'registered-mcp/detail': () => {
    if (selectedRemoteMcp.value) dismissRemoteMcpError()
    else leaveUnavailablePage()
  },
  runtime: () => void loadRuntime(),
}

const editors: Partial<
  Record<
    SettingsPage,
    { hasUnsaved: { value: boolean }; discard: () => void; save: () => Promise<boolean> }
  >
> = {
  'system-prompt': {
    hasUnsaved: hasUnsavedSystemPrompt,
    discard: discardSystemPromptChanges,
    save: saveSystemPrompt,
  },
  'delegation-prompts/edit': {
    hasUnsaved: hasUnsavedDelegationPrompt,
    discard: discardDelegationPromptChanges,
    save: saveDelegationPrompt,
  },
  restart: {
    hasUnsaved: hasUnsavedSelfRestart,
    discard: discardSelfRestartChanges,
    save: saveSelfRestart,
  },
}

export function prepareSettingsPage() {
  const page = settingsPage.value
  const returned = !!shownPage && parentPage(shownPage) === page
  shownPage = page
  if (page && !returned) untracked(() => prepare[page]?.())
}

function shownEditor() {
  return settingsPage.value ? editors[settingsPage.value] : undefined
}

confirmLeaveWhen(() => !!shownEditor()?.hasUnsaved.value)

export function discardAndLeave() {
  shownEditor()?.discard()
  finishLeaving()
}

export async function saveAndLeave() {
  if (await shownEditor()?.save()) finishLeaving()
  else stayOnSettingsPage()
}
