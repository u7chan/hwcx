import { basename, isAbsolute } from 'node:path'
import { randomBytes } from 'node:crypto'
import { Hono } from 'hono'
import type { Session } from '../auth/auth'
import type { Workspace } from '../projects/agents'
import { generatedImageFile } from './generated-images'
import { pageExtensions } from './linked-files'
import { localPath, visibleWorkspaceFile } from './workspace-files'

const lifetimeMs = 60 * 60 * 1000
const webExtensions = /\.(?:html?|css|m?js|png|jpe?g|webp|gif|avif|svg|ico|woff2?|ttf|otf)$/i
const generatedPrefix = '.generated/'

const isolationHeaders = {
  'Content-Security-Policy': 'sandbox allow-scripts allow-forms allow-modals',
  'Access-Control-Allow-Origin': '*',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
}

type Preview = Pick<Workspace, 'cli' | 'cwd'> & {
  session: Session
  expires: number
  temporaryPage?: string
}

export function workspacePage(cwd: string, path: string, temporaryPaths?: ReadonlySet<string>) {
  return visibleWorkspaceFile(cwd, path, pageExtensions, temporaryPaths)
}

function previewUrl(token: string, path: string) {
  return `/preview/${token}/${path.split('/').map(encodeURIComponent).join('/')}`
}

async function localImageUrl({ cli, cwd }: Preview, token: string, path: string) {
  const [name = '', threadId = ''] = path.split('/').reverse()
  const generated = cli && generatedImageFile(cli, threadId, name)
  if (generated?.name === path) return previewUrl(token, generatedPrefix + threadId + '/' + name)
  const image = await visibleWorkspaceFile(cwd, path, webExtensions)
  return image && previewUrl(token, image.path)
}

async function previewFile({ cli, cwd, temporaryPage }: Preview, path: string) {
  if (temporaryPage) {
    if (path !== basename(temporaryPage)) return null
    const found = await workspacePage(cwd, temporaryPage, new Set([temporaryPage]))
    return found && Bun.file(found.file)
  }
  if (path.startsWith(generatedPrefix)) {
    const [threadId = '', name = ''] = path.slice(generatedPrefix.length).split('/')
    const file = cli && generatedImageFile(cli, threadId, name)
    return file && (await file.exists()) ? file : null
  }
  const found = await visibleWorkspaceFile(cwd, path, webExtensions)
  return found && Bun.file(found.file)
}

export class PagePreviews {
  private previews = new Map<string, Preview>()

  open(session: Session, { cli, cwd }: Workspace, path: string) {
    for (const token of this.previews.keys()) this.find(token)
    const token = randomBytes(32).toString('base64url')
    const temporaryPage = isAbsolute(path) ? path : undefined
    this.previews.set(token, { cli, cwd, session, temporaryPage, expires: Date.now() + lifetimeMs })
    return previewUrl(token, temporaryPage ? basename(path) : path)
  }

  find(token: string) {
    const preview = this.previews.get(token)
    if (!preview) return
    const { session, expires } = preview
    if (!session.revoked && Math.min(expires, session.expires) > Date.now()) return preview
    this.previews.delete(token)
  }
}

export function previewRoutes(previews: PagePreviews) {
  return new Hono().get('/:token/:path{.+}', async (c) => {
    const { token, path } = c.req.param()
    const preview = previews.find(token)
    if (!preview)
      return c.text('プレビューの期限が切れました。再読み込みしてください', 404, isolationHeaders)
    const file = await previewFile(preview, path)
    if (!file) return c.text('ファイルが見つかりません', 404, isolationHeaders)
    const response = new Response(file, { headers: isolationHeaders })
    if (preview.temporaryPage || !pageExtensions.test(path)) return response
    return new HTMLRewriter()
      .on('img[src^="file://"]', {
        async element(image) {
          const url = await localImageUrl(preview, token, localPath(image.getAttribute('src')!))
          if (url) image.setAttribute('src', url)
        },
      })
      .transform(response)
  })
}
