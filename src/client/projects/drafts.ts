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

function openDatabase() {
  const opening = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('hwcx-drafts', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('images')
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  opening.catch(() => (database = undefined))
  return opening
}

export async function copyToMemory(file: File) {
  const { name, type, lastModified } = file
  return new File([await file.arrayBuffer()], name, { type, lastModified })
}

export async function draftFiles(hash: string, files?: File[]): Promise<File[]> {
  const db = await (database ??= openDatabase())
  const stored = await new Promise<File[]>((resolve, reject) => {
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
  return files ? stored : Promise.all(stored.map(copyToMemory))
}
