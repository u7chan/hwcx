import { computed, signal } from 'hono/jsx/signal'
import {
  isolatedProviders,
  isolationUnavailableReason,
  type Folder,
  type NewIsolatedAgent,
} from '../../shared/isolation'
import { agentHash, type Provider } from '../../shared/project'
import { api } from '../api'
import { isolationSettings } from '../settings/isolation-store'
import { loadRemoteMcp } from '../settings/remote-mcp-store'
import { foldersWithFiles, type RootChoice } from './folder-selection'
import { navigate } from './navigation-store'
import { updateProjects } from './projects-store'

export type EditedFolder = { creating: boolean; parent: string; name: string; existing: string }

const newFolder: EditedFolder = { creating: true, parent: '', name: '', existing: '' }

export const requestFolders = signal<Folder | null>(null)
export const requestError = signal('')
export const creatingIsolatedAgent = signal(false)
export const requestTask = signal('')
export const editedFolder = signal(newFolder)
export const shownFolders = signal<ReadonlySet<string>>(new Set())
export const requestTools = signal<ReadonlyMap<string, ReadonlySet<string>>>(new Map())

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

export function setFoldersShown(paths: string[], shown: boolean) {
  const next = new Set(shownFolders.value)
  for (const path of paths) {
    if (shown) next.add(path)
    else next.delete(path)
  }
  shownFolders.value = next
}

export function setToolsUsable(server: string, tools: string[], usable: boolean) {
  const names = new Set(requestTools.value.get(server))
  for (const name of tools) {
    if (usable) names.add(name)
    else names.delete(name)
  }
  const next = new Map(requestTools.value)
  if (names.size) next.set(server, names)
  else next.delete(server)
  requestTools.value = next
}

export function chooseShownFolders(root: Folder, choice: RootChoice) {
  const paths =
    choice === 'all'
      ? foldersWithFiles(root, editedPath.value)
      : choice === 'direct' && root.files
        ? ['']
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
    requestTools.value = new Map()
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
      return false
    }
    updateProjects((projects) =>
      projects.map((project) =>
        project.id === source.projectId
          ? { ...project, agents: [...project.agents.filter(({ id }) => id !== agent.id), agent] }
          : project,
      ),
    )
    editedFolder.value = { ...editedFolder.value, name: '', existing: '' }
    requestTools.value = new Map()
    if (!input.task) navigate(agentHash(source.projectId, agent.id), 'GUI')
    return true
  } catch {
    requestError.value = '結果を確認できませんでした。エージェント一覧を確認してください'
    return false
  } finally {
    creatingIsolatedAgent.value = false
  }
}
