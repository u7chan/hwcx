import { useEffect, useRef, useState } from 'hono/jsx'
import { saveDraftFiles } from './drafts-store'
import { draftReferences, setDraftReferences } from './references-store'
import { StrokeIcon, fileIconPath } from './stroke-icon'
import { ImagePreview } from './image-preview'
import {
  imageTypes,
  maxAttachmentBytes,
  maxAttachments,
  maxReferences,
} from '../../shared/attachments'
import { ReferenceChip } from './reference-chip'
type Attachment = { id: number; file: File; url?: string; removing?: boolean }

let nextAttachmentId = 0

function acceptFiles(files: File[], room: number) {
  const accepted: File[] = []
  let warning = ''
  for (const file of files) {
    if (accepted.length >= room) {
      warning = `ファイルは最大${maxAttachments}個までです`
      break
    }
    if (!file.size || file.size > maxAttachmentBytes) {
      warning = `空でない${maxAttachmentBytes / 1024 / 1024}MB以下のファイルを添付してください`
      continue
    }
    accepted.push(file)
  }
  return { accepted, warning }
}

async function shrinkAway(element: HTMLElement) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
  await element
    .animate(
      [
        { transform: 'scale(1)', opacity: 1 },
        { transform: 'scale(.55)', opacity: 0 },
      ],
      { duration: 170, easing: 'ease-in', fill: 'forwards' },
    )
    .finished.catch(() => {})
}

export function useAttachments(
  agent: { projectId: string; id: string },
  hash: string,
  files: File[],
  error: string | undefined,
  focusInput: () => void,
) {
  const urls = useRef(new Set<string>())
  function toAttachment(file: File): Attachment {
    const id = nextAttachmentId++
    if (!imageTypes.includes(file.type)) return { id, file }
    const url = URL.createObjectURL(file)
    urls.current.add(url)
    return { id, file, url }
  }
  const [attachments, setAttachments] = useState<Attachment[]>(() => files.map(toAttachment))
  const [notice, setNotice] = useState(error ?? '')
  function persist(list: Attachment[]) {
    void saveDraftFiles(
      hash,
      list.map((item) => item.file),
    ).catch(() => setNotice('添付ファイルの下書きを保存できませんでした'))
  }
  useEffect(
    () => () => {
      for (const url of urls.current) URL.revokeObjectURL(url)
    },
    [],
  )
  function release(attachment: Attachment) {
    if (!attachment.url) return
    URL.revokeObjectURL(attachment.url)
    urls.current.delete(attachment.url)
  }
  const references = draftReferences(agent.projectId, agent.id)
  const shownReferences = useRef(references.length)
  useEffect(() => {
    if (references.length > shownReferences.current) focusInput()
    shownReferences.current = references.length
  }, [references.length])
  const hasFiles = attachments.length > 0 || references.length > 0
  const limitWarning =
    attachments.length > maxAttachments
      ? `ファイルを${maxAttachments}個以下に減らしてください`
      : references.length > maxReferences
        ? `参照を${maxReferences}個以下に減らしてください`
        : ''
  function addFiles(added: File[]) {
    focusInput()
    const { accepted, warning } = acceptFiles(added, maxAttachments - attachments.length)
    setNotice(warning)
    if (!accepted.length) return
    const next = [...attachments, ...accepted.map(toAttachment)]
    setAttachments(next)
    persist(next)
  }
  async function removeReference(path: string, element: HTMLElement) {
    await shrinkAway(element)
    setDraftReferences(
      agent.projectId,
      agent.id,
      draftReferences(agent.projectId, agent.id).filter((item) => item !== path),
    )
  }
  async function remove(attachment: Attachment, element: HTMLElement) {
    setNotice('')
    persist(attachments.filter((item) => item.id !== attachment.id && !item.removing))
    setAttachments((list) =>
      list.map((item) => (item.id === attachment.id ? { ...item, removing: true } : item)),
    )
    await shrinkAway(element)
    setAttachments((list) => list.filter((item) => item.id !== attachment.id))
    release(attachment)
  }
  const removing = attachments.some((attachment) => attachment.removing)

  function clear() {
    attachments.forEach(release)
    setAttachments([])
    setNotice('')
    if (attachments.length) persist([])
    if (references.length) setDraftReferences(agent.projectId, agent.id, [])
  }
  return {
    attachments,
    references,
    hasFiles,
    limitWarning,
    notice,
    removing,
    canAdd: attachments.length < maxAttachments,
    addFiles,
    remove,
    removeReference,
    clear,
  }
}

export function AttachmentList({
  draft,
  busy,
  hidden,
}: {
  draft: ReturnType<typeof useAttachments>
  busy: boolean
  hidden: boolean
}) {
  const { attachments, references, hasFiles, limitWarning, notice, remove, removeReference } = draft
  return (
    <div class="attachments" hidden={hidden || (!hasFiles && !notice)}>
      {references.map((path) => (
        <div class="attachment file" key={path}>
          <ReferenceChip path={path} among={references} />
          <button
            type="button"
            class="remove-attachment"
            disabled={busy}
            onPointerDown={(event) => event.preventDefault()}
            onClick={(event) =>
              removeReference(path, (event.currentTarget as HTMLButtonElement).parentElement!)
            }
          >
            ×
          </button>
        </div>
      ))}
      {attachments.map((attachment, index) => (
        <div class={attachment.url ? 'attachment' : 'attachment file'} key={attachment.id}>
          {attachment.url ? (
            <ImagePreview
              src={attachment.url}
              alt={`添付画像${index + 1}`}
              disabled={busy || attachment.removing}
            />
          ) : (
            <span class="file-chip">
              <StrokeIcon path={fileIconPath} size={18} />
              <span>{attachment.file.name}</span>
            </span>
          )}
          <button
            type="button"
            class="remove-attachment"
            disabled={busy || attachment.removing}
            onPointerDown={(event) => event.preventDefault()}
            onClick={(event) =>
              remove(attachment, (event.currentTarget as HTMLButtonElement).parentElement!)
            }
          >
            ×
          </button>
        </div>
      ))}
      {(limitWarning || notice) && <small role="alert">{limitWarning || notice}</small>}
    </div>
  )
}
