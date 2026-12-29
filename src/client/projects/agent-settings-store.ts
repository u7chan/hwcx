import { signal } from 'hono/jsx/signal'
import type { Agent, CurrentSettings } from '../../shared/project'
import { api } from '../api'
import { loadRemoteMcpServers } from '../settings/remote-mcp-store'

export const agentSettingsDialog = signal<{
  agent: Agent
  open: boolean
  current?: CurrentSettings
} | null>(null)

async function readCurrentSettings({ id, model, effort, permissionMode }: Agent) {
  try {
    const response = await api.agents[':id'].settings.$get({ param: { id } })
    if (response.ok) return await response.json()
  } catch {}
  return { model, effort, permissionMode, modelConfirmed: false, permissionRead: false }
}

export async function openAgentSettings(agent: Agent) {
  void loadRemoteMcpServers()
  const opened = { agent, open: true }
  agentSettingsDialog.value = opened
  const current = await readCurrentSettings(agent)
  if (agentSettingsDialog.value === opened) agentSettingsDialog.value = { ...opened, current }
}

export function closeAgentSettings() {
  const dialog = agentSettingsDialog.value
  if (dialog) agentSettingsDialog.value = { ...dialog, open: false }
}
