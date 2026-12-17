import { signal } from 'hono/jsx/signal'
import { maxReferences } from '../../shared/attachments'
import { readDraftReferences, writeDraftReferences } from './drafts'
import { getSelectedAgent } from './projects-store'

const draftChanges = signal(0)

export function draftReferences(projectId: string, agentId: string) {
  void draftChanges.value
  return readDraftReferences(projectId, agentId)
}

export function setDraftReferences(projectId: string, agentId: string, paths: string[]) {
  writeDraftReferences(projectId, agentId, paths)
  draftChanges.value++
}

export function addDraftReference(path: string) {
  const agent = getSelectedAgent()
  if (!agent) return
  const paths = new Set([...readDraftReferences(agent.projectId, agent.id), path])
  setDraftReferences(agent.projectId, agent.id, Array.from(paths).slice(0, maxReferences))
}

export const draggedReference = signal<string | null>(null)

export function setDraggedReference(path: string | null) {
  draggedReference.value = path
}
