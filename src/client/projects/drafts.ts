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

let database: Promise<IDBDatabase> | undefined

export async function draftImages(hash: string, files?: File[]): Promise<File[]> {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('hwcx-drafts', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('images')
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  const db = await database
  return new Promise((resolve, reject) => {
    const tx = db.transaction('images', files ? 'readwrite' : 'readonly')
    const store = tx.objectStore('images')
    const request = !files
      ? store.get(hash)
      : files.length
        ? store.put(files, hash)
        : store.delete(hash)
    tx.oncomplete = () => resolve(files ?? request.result ?? [])
    tx.onabort = () => reject(tx.error)
  })
}
