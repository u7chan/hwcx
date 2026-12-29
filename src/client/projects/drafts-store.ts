import { signal } from 'hono/jsx/signal'
import { api } from '../api'
import { agentHash } from '../../shared/project'
import { chatHash } from './navigation-store'
import {
  draftFiles,
  readDraft,
  readDraftReferences,
  writeDraft,
  writeDraftReferences,
} from './drafts'

export const restoredFiles = signal<{ hash: string; files: File[]; error?: string } | null>(null)

export function watchDraftFiles() {
  const hash = chatHash.value
  restoredFiles.value = null
  if (!hash.startsWith('#chat/')) return
  let active = true
  void draftFiles(hash).then(
    (files) => {
      if (active) restoredFiles.value = { hash, files }
    },
    () => {
      if (active)
        restoredFiles.value = { hash, files: [], error: '添付ファイルを復元できませんでした' }
    },
  )
  return () => {
    active = false
  }
}

export async function saveDraftFiles(hash: string, files: File[]) {
  if (chatHash.value === hash) restoredFiles.value = { hash, files }
  await draftFiles(hash, files)
}

export const draftRestorations = signal(0)

const submissions = new Map<string, PromiseWithResolvers<void>>()

export function isSubmittingDraft(hash: string) {
  return submissions.has(hash)
}

export function startSubmittingDraft(hash: string) {
  submissions.set(hash, Promise.withResolvers())
}

export function finishSubmittingDraft(hash: string) {
  submissions.get(hash)?.resolve()
  submissions.delete(hash)
}

export function reloadDraft(hash: string) {
  if (chatHash.value === hash) draftRestorations.value++
}

export async function replaceDraftText(
  projectId: string,
  agentId: string,
  previous: string,
  next: string,
) {
  const hash = agentHash(projectId, agentId)
  await submissions.get(hash)?.promise
  const draft = readDraft(projectId, agentId)
  const kept =
    draft === previous
      ? ''
      : previous && draft.endsWith('\n' + previous)
        ? draft.slice(0, -previous.length - 1)
        : draft
  writeDraft(projectId, agentId, [kept, next].filter(Boolean).join('\n'))
  reloadDraft(hash)
}

export async function restoreDraft(
  projectId: string,
  agentId: string,
  {
    unsent,
    attachments = [],
    references = [],
  }: {
    unsent: string
    attachments?: { batch: string; name: string }[]
    references?: string[]
  },
) {
  const hash = agentHash(projectId, agentId)
  let error = ''
  const files = await Promise.all(
    attachments.map(async ({ batch, name }) => {
      try {
        const response = await api.conversation.attachments[':batch'][':name'].$get({
          param: { batch, name },
        })
        if (!response.ok) throw new Error()
        const blob = await response.blob()
        return new File([blob], name.replace(/^[1-8]-/, ''), { type: blob.type })
      } catch {
        error = '復元できなかった添付ファイルがあります'
        return null
      }
    }),
  )
  await submissions.get(hash)?.promise
  const recovered = files.filter((file) => file !== null)
  if (recovered.length) {
    try {
      const current = restoredFiles.value
      const existing = current?.hash === hash ? current.files : await draftFiles(hash)
      await saveDraftFiles(hash, [...recovered, ...existing])
    } catch {
      error = '添付ファイルの下書きを保存できませんでした'
    }
  }
  if (references.length)
    writeDraftReferences(projectId, agentId, [
      ...new Set([...references, ...readDraftReferences(projectId, agentId)]),
    ])
  const draft = readDraft(projectId, agentId)
  writeDraft(projectId, agentId, [unsent, draft].filter(Boolean).join('\n'))
  draftRestorations.value++
  return error
}
