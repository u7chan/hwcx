import { readStorage, writeStorage } from '../storage'

export function readDraft(projectId: string, agentId: string) {
  return readStorage(`${projectId}:${agentId}:draft`)
}

export function writeDraft(projectId: string, agentId: string, text: string) {
  writeStorage(`${projectId}:${agentId}:draft`, text)
}

export function readDraftReferences(projectId: string, agentId: string): string[] {
  return JSON.parse(readStorage(`${projectId}:${agentId}:references`) || '[]')
}

export function writeDraftReferences(projectId: string, agentId: string, paths: string[]) {
  writeStorage(`${projectId}:${agentId}:references`, paths.length ? JSON.stringify(paths) : '')
}

let database: Promise<IDBDatabase> | undefined

export async function draftFiles(hash: string, files?: File[]): Promise<File[]> {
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
