import { basename } from 'node:path'
import { maxTextPreviewBytes } from '../../shared/previews'
import { visibleWorkspaceFile, workspaceFile } from './workspace-files'
import { isHidden, isTracked, withheldReason } from './workspace-tree'

export const pageExtensions = /\.html?$/i
const pdfExtensions = /\.pdf$/i
const textExtensions = /\.(?:md|txt|csv|json|ya?ml|log)$/i
const linkedExtensions = /\.(?:html?|md|txt|csv|json|ya?ml|log|zip|xlsx|docx|pptx|pdf)$/i

const anyExtension = /(?:)/

export type LinkedFile = { path: string; view: 'page' | 'text' | 'pdf' | 'download' }

export async function linkedFile(
  cwd: string,
  path: string,
  temporaryPaths?: ReadonlySet<string>,
): Promise<LinkedFile | null> {
  const found = await visibleWorkspaceFile(cwd, path, linkedExtensions, temporaryPaths)
  if (!found) return null
  if (pageExtensions.test(found.path)) return { path: found.path, view: 'page' }
  if (pdfExtensions.test(found.path)) return { path: found.path, view: 'pdf' }
  const readable = textExtensions.test(found.path) && found.size <= maxTextPreviewBytes
  return { path: found.path, view: readable ? 'text' : 'download' }
}

function encodeFileName(name: string) {
  return encodeURIComponent(name).replace(
    /['()*]/g,
    (char) => '%' + char.charCodeAt(0).toString(16).toUpperCase(),
  )
}

export async function linkedFileResponse(
  cwd: string,
  path: string,
  temporaryPaths?: ReadonlySet<string>,
) {
  const found = await workspaceFile(cwd, path, anyExtension, temporaryPaths)
  if (!found) return null
  const withheld = isHidden(found.path) && withheldReason(found.path)
  if (withheld && !isTracked(cwd, found.path)) return null
  const disposition = pdfExtensions.test(found.path) ? 'inline' : 'attachment'
  return new Response(Bun.file(found.file), {
    headers: {
      'Content-Disposition': `${disposition}; filename*=UTF-8''${encodeFileName(basename(found.path))}`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}
