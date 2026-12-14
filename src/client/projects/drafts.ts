function key(projectId: string, agentId: string) {
  return `hwcx:${projectId}:${agentId}:draft`
}

export function readDraft(projectId: string, agentId: string) {
  try {
    return localStorage.getItem(key(projectId, agentId)) ?? ''
  } catch {
    return ''
  }
}

export function writeDraft(projectId: string, agentId: string, text: string) {
  try {
    if (text) localStorage.setItem(key(projectId, agentId), text)
    else localStorage.removeItem(key(projectId, agentId))
  } catch {
    // Keep editing available when storage is disabled or full.
  }
}
