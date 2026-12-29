import { signal } from 'hono/jsx/signal'
import type { Agent } from '../../shared/project'
import { loadRemoteMcpServers } from '../settings/remote-mcp-store'

export const agentSettingsDialog = signal<{ agent: Agent; open: boolean } | null>(null)

export function openAgentSettings(agent: Agent) {
  void loadRemoteMcpServers()
  agentSettingsDialog.value = { agent, open: true }
}

export function closeAgentSettings() {
  const dialog = agentSettingsDialog.value
  if (dialog) agentSettingsDialog.value = { ...dialog, open: false }
}
