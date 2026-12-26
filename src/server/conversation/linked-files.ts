import { readdir } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { maxTextPreviewBytes } from '../../shared/previews'
import { privateHeaders } from './private-response'
import { visibleWorkspaceFile, workspaceFile } from './workspace-files'
import {
  hasDotName,
  isHiddenName,
  isWithheld,
  safeWorkspaceFolder,
  withheldReason,
  workspaceFiles,
} from './workspace-tree'
import { maxZipEntries, type ZipSource, zipStream } from './zip'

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
    ...privateHeaders,
    'Content-Disposition': `${disposition}; filename*=UTF-8''${encodeFileName(name)}`,
  }
}

async function readableFile(cwd: string, path: string, temporaryPaths?: ReadonlySet<string>) {
  const found = await workspaceFile(cwd, path, anyExtension, temporaryPaths)
  if (!found) return null
  const linkable = !hasDotName(found.path) && linkedExtensions.test(found.path)
  return !linkable && isWithheld(cwd, found.path) ? null : found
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

async function collectIgnoredFolderFiles(
  cwd: string,
  folder: string,
): Promise<ZipSource[] | 'tooLarge' | null> {
  const dir = await safeWorkspaceFolder(cwd, folder)
  if (!dir) return null
  const files: ZipSource[] = []
  let bytes = 0
  const prefix = dir.rel + '/'
  const visit = async (currentDir: string, currentRel: string): Promise<'tooLarge' | null> => {
    const entries = await readdir(currentDir, { withFileTypes: true })
    for (const entry of entries) {
      const rel = `${currentRel}/${entry.name}`
      if (entry.isDirectory()) {
        if (isHiddenName(entry.name)) continue
        if ((await visit(join(currentDir, entry.name), rel)) === 'tooLarge') return 'tooLarge'
      } else if (entry.isFile() || entry.isSymbolicLink()) {
        if (withheldReason(rel)) continue
        const found = await readableFile(cwd, rel)
        if (!found || isWithheld(cwd, found.path)) continue
        if (files.length >= maxZipEntries) return 'tooLarge'
        bytes += found.size
        if (bytes > maxFolderBytes) return 'tooLarge'
        files.push({
          name: join(basename(folder), rel.slice(prefix.length)),
          modifiedMs: found.version,
          read: () => Bun.file(found.file).bytes(),
        })
      }
    }
    return null
  }
  if ((await visit(dir.target, dir.rel)) === 'tooLarge') return 'tooLarge'
  return files.length ? files : null
}

export async function zippedFolder(cwd: string, folder: string) {
  const all = await workspaceFiles(cwd)
  const listed = all.filter(
    ({ path, change, withheld, folder: isFolder }) =>
      path.startsWith(folder) && change !== 'D' && !withheld && !isFolder,
  )
  let files: ZipSource[] | 'tooLarge' | null
  if (listed.length) {
    if (listed.length > maxZipEntries) return 'tooLarge'
    files = []
    let bytes = 0
    for (const { path } of listed) {
      const found = await readableFile(cwd, path)
      if (!found || isWithheld(cwd, found.path)) continue
      bytes += found.size
      if (bytes > maxFolderBytes) return 'tooLarge'
      files.push({
        name: join(basename(folder), path.slice(folder.length)),
        modifiedMs: found.version,
        read: () => Bun.file(found.file).bytes(),
      })
    }
    if (!files.length) return null
  } else {
    const insideIgnored = all.some(
      (entry) =>
        entry.folder && entry.ignored && !entry.withheld && folder.startsWith(entry.path + '/'),
    )
    if (!insideIgnored) return null
    files = await collectIgnoredFolderFiles(cwd, folder)
    if (!files || files === 'tooLarge') return files
  }
  return new Response(zipStream(files), {
    headers: {
      ...downloadHeaders('attachment', basename(folder) + '.zip'),
      'Content-Type': 'application/zip',
    },
  })
}
