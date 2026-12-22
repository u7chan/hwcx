import { basename, join } from 'node:path'
import { maxTextPreviewBytes } from '../../shared/previews'
import { visibleWorkspaceFile, workspaceFile } from './workspace-files'
import { isHidden, isTracked, withheldReason, workspaceFiles } from './workspace-tree'
import { maxZipEntries, zipStream } from './zip'

export const pageExtensions = /\.html?$/i
const pdfExtensions = /\.pdf$/i
const audioExtensions = /\.(?:wav|mp3|mpeg)$/i
const textExtensions = /\.(?:md|txt|csv|json|ya?ml|log)$/i
const linkedExtensions =
  /\.(?:html?|md|txt|csv|json|ya?ml|log|zip|xlsx|docx|pptx|pdf|wav|mp3|mpeg)$/i

const anyExtension = /(?:)/

export type LinkedFile = { path: string; view: 'page' | 'text' | 'pdf' | 'audio' | 'download' }

export async function linkedFile(
  cwd: string,
  path: string,
  temporaryPaths?: ReadonlySet<string>,
): Promise<LinkedFile | null> {
  const found = await visibleWorkspaceFile(cwd, path, linkedExtensions, temporaryPaths)
  if (!found) return null
  if (pageExtensions.test(found.path)) return { path: found.path, view: 'page' }
  if (pdfExtensions.test(found.path)) return { path: found.path, view: 'pdf' }
  if (audioExtensions.test(found.path)) return { path: found.path, view: 'audio' }
  const readable = textExtensions.test(found.path) && found.size <= maxTextPreviewBytes
  return { path: found.path, view: readable ? 'text' : 'download' }
}

function encodeFileName(name: string) {
  return encodeURIComponent(name).replace(
    /['()*]/g,
    (char) => '%' + char.charCodeAt(0).toString(16).toUpperCase(),
  )
}

function downloadHeaders(disposition: 'inline' | 'attachment', name: string) {
  return {
    'Content-Disposition': `${disposition}; filename*=UTF-8''${encodeFileName(name)}`,
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  }
}

async function readableFile(cwd: string, path: string, temporaryPaths?: ReadonlySet<string>) {
  const found = await workspaceFile(cwd, path, anyExtension, temporaryPaths)
  if (!found) return null
  const linkable = !isHidden(found.path) && linkedExtensions.test(found.path)
  const withheld = !linkable && withheldReason(found.path)
  return withheld && !isTracked(cwd, found.path) ? null : found
}

export async function linkedFileResponse(
  cwd: string,
  path: string,
  temporaryPaths?: ReadonlySet<string>,
) {
  const found = await readableFile(cwd, path, temporaryPaths)
  if (!found) return null
  const disposition = pdfExtensions.test(found.path) ? 'inline' : 'attachment'
  const type = /\.mpeg$/i.test(found.path) ? 'audio/mpeg' : undefined
  return new Response(Bun.file(found.file, { type }), {
    headers: downloadHeaders(disposition, basename(found.path)),
  })
}

const maxFolderBytes = 1024 ** 3

export async function zippedFolder(cwd: string, folder: string) {
  const listed = (await workspaceFiles(cwd)).filter(
    ({ path, change, withheld }) => path.startsWith(folder) && change !== 'D' && !withheld,
  )
  if (!listed.length) return null
  if (listed.length > maxZipEntries) return 'tooLarge'
  const files = []
  let bytes = 0
  for (const { path } of listed) {
    const found = await readableFile(cwd, path)
    if (!found) continue
    bytes += found.size
    if (bytes > maxFolderBytes) return 'tooLarge'
    files.push({
      name: join(basename(folder), path.slice(folder.length)),
      modifiedMs: found.version,
      read: () => Bun.file(found.file).bytes(),
    })
  }
  return new Response(zipStream(files), {
    headers: {
      ...downloadHeaders('attachment', basename(folder) + '.zip'),
      'Content-Type': 'application/zip',
    },
  })
}
