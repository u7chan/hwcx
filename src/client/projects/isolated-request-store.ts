import { computed, signal } from 'hono/jsx/signal'
import {
  isolatedProviders,
  isRegisteredAs,
  isolationUnavailableReason,
  type Folder,
  type GivenTools,
  type NewIsolatedAgent,
} from '../../shared/isolation'
import type { McpTool, RemoteMcpServer } from '../../shared/mcp'
import { agentHash, type Provider } from '../../shared/project'
import { api } from '../api'
import { isolationSettings } from '../settings/isolation-store'
import { loadRemoteMcp, remoteMcpServers } from '../settings/remote-mcp-store'
import { foldersWithFiles, rootFileKey, rootFiles, type RootChoice } from './folder-selection'
import { navigate } from './navigation-store'
import { updateProjects } from './projects-store'

export type EditedFolder = {
  agentCreatesFolder?: boolean
  creating: boolean
  parent: string
  name: string
  existing: string
}

const newFolder: EditedFolder = { creating: true, parent: '', name: '', existing: '' }

export const requestFolders = signal<Folder | null>(null)
export const requestError = signal('')
export const creatingIsolatedAgent = signal(false)
export const requestTask = signal('')
export const editedFolder = signal(newFolder)
export const shownFolders = signal<ReadonlySet<string>>(new Set())
export const browserEnabled = signal(true)
const chosenTools = signal<GivenTools[]>([])
export const requestTools = computed(() =>
  chosenTools.value.filter((item) =>
    remoteMcpServers.value?.some((server) => isRegisteredAs(server, item)),
  ),
)

const chosenProvider = signal<Provider | null>(null)

export const unavailableReason = (provider: Provider) =>
  isolationSettings.value ? isolationUnavailableReason(isolationSettings.value, provider) : ''

export const requestProvider = computed<Provider>(
  () =>
    chosenProvider.value ??
    isolatedProviders.find((provider) => unavailableReason(provider) === undefined) ??
    'claude',
)

let workspace = ''

export const editedPath = computed(() => {
  const { creating, parent, name, existing } = editedFolder.value
  if (editedFolder.value.agentCreatesFolder) return ''
  if (!creating) return existing
  return name.trim() && [parent, name.trim()].filter(Boolean).join('/')
})

export function chooseProvider(provider: Provider) {
  chosenProvider.value = provider
}

export function changeTask(task: string) {
  requestTask.value = task
}

export function changeEditedFolder(changes: Partial<EditedFolder>) {
  editedFolder.value = { ...editedFolder.value, ...changes }
}

export function setBrowserEnabled(enabled: boolean) {
  browserEnabled.value = enabled
}

export function setFoldersShown(paths: string[], shown: boolean) {
  const next = new Set(shownFolders.value)
  for (const path of paths) {
    if (shown) next.add(path)
    else next.delete(path)
  }
  shownFolders.value = next
}

export function setToolsUsable(
  { name: server, url }: RemoteMcpServer,
  tools: McpTool[],
  usable: boolean,
) {
  const current = requestTools.value.find((item) => item.server === server)
  const names = tools.map(({ name }) => name)
  const others = requestTools.value.filter((item) => item.server !== server)
  const kept = (current?.tools ?? []).filter((name) => !names.includes(name))
  const next = usable ? [...kept, ...names] : kept
  const known = {
    ...current?.descriptions,
    ...Object.fromEntries(tools.map(({ name, description }) => [name, description])),
  }
  const descriptions = Object.fromEntries(
    next.flatMap((name) => {
      const description = Object.hasOwn(known, name) ? known[name] : undefined
      return description ? [[name, description]] : []
    }),
  )
  chosenTools.value = next.length ? [...others, { server, url, tools: next, descriptions }] : others
}

export function chooseShownFolders(root: Folder, choice: RootChoice) {
  const paths =
    choice === 'all'
      ? foldersWithFiles(root, editedPath.value)
      : choice === 'direct'
        ? rootFiles(root).map(rootFileKey)
        : []
  shownFolders.value = new Set(paths)
}

export async function openIsolatedRequest(agentId: string, workspaceKey: string) {
  requestError.value = ''
  requestFolders.value = null
  if (workspace !== workspaceKey) {
    workspace = workspaceKey
    requestTask.value = ''
    editedFolder.value = newFolder
    shownFolders.value = new Set()
    chosenTools.value = []
    browserEnabled.value = true
  }
  void loadRemoteMcp()
  try {
    const response = await api.agents[':id'].folders.$get({ param: { id: agentId } })
    const data = await response.json()
    if (workspace !== workspaceKey) return
    if ('error' in data) {
      requestError.value = data.error
      return
    }
    const existing = new Set(foldersWithFiles(data, ''))
    shownFolders.value = new Set([...shownFolders.value].filter((path) => existing.has(path)))
    requestFolders.value = data
  } catch {
    requestError.value = 'フォルダーの一覧を取得できませんでした'
  }
}

export async function createIsolatedAgent(
  source: { id: string; projectId: string },
  input: NewIsolatedAgent,
) {
  creatingIsolatedAgent.value = true
  requestError.value = ''
  try {
    const response = await api.agents[':id']['isolated-agents'].$post({
      param: { id: source.id },
      json: input,
    })
    const agent = await response.json()
    if ('error' in agent) {
      requestError.value = agent.error
      if (input.tools.length) void loadRemoteMcp()
      return false
    }
    updateProjects((projects) =>
      projects.map((project) =>
        project.id === source.projectId
          ? { ...project, agents: [...project.agents.filter(({ id }) => id !== agent.id), agent] }
          : project,
      ),
    )
    editedFolder.value = {
      ...editedFolder.value,
      agentCreatesFolder: false,
      name: '',
      existing: '',
    }
    chosenTools.value = []
    if (!input.task) navigate(agentHash(source.projectId, agent.id), 'GUI')
    return true
  } catch {
    requestError.value = '結果を確認できませんでした。エージェント一覧を確認してください'
    return false
  } finally {
    creatingIsolatedAgent.value = false
  }
}
