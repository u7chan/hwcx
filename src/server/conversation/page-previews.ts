import { randomBytes } from 'node:crypto'
import { Hono } from 'hono'
import type { Session } from '../auth/auth'
import type { Target } from '../projects/agents'
import { generatedImageFile } from './generated-images'
import { localPath, workspaceFile } from './workspace-files'

const lifetimeMs = 60 * 60 * 1000
const pageExtensions = /\.html?$/i
const webExtensions = /\.(?:html?|css|m?js|png|jpe?g|webp|gif|avif|svg|ico|woff2?|ttf|otf)$/i
const generatedPrefix = '.generated/'

const isolationHeaders = {
  'Content-Security-Policy': 'sandbox allow-scripts allow-forms allow-modals',
  'Access-Control-Allow-Origin': '*',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
}

type Preview = Pick<Target, 'cli' | 'cwd'> & { session: Session; expires: number }

async function visibleFile(cwd: string, path: string, extensions: RegExp) {
  const found = await workspaceFile(cwd, path, extensions)
  return found?.path.split('/').some((part) => part.startsWith('.')) ? null : found
}

export function workspacePage(cwd: string, path: string) {
  return visibleFile(cwd, path, pageExtensions)
}

function previewUrl(token: string, path: string) {
  return `/preview/${token}/${path.split('/').map(encodeURIComponent).join('/')}`
}

async function localImageUrl({ cli, cwd }: Preview, token: string, path: string) {
  const [name = '', threadId = ''] = path.split('/').reverse()
  const generated = generatedImageFile(cli, threadId, name)
  if (generated?.name === path) return previewUrl(token, generatedPrefix + threadId + '/' + name)
  const image = await visibleFile(cwd, path, webExtensions)
  return image && previewUrl(token, image.path)
}

async function previewFile({ cli, cwd }: Preview, path: string) {
  if (path.startsWith(generatedPrefix)) {
    const [threadId = '', name = ''] = path.slice(generatedPrefix.length).split('/')
    const file = generatedImageFile(cli, threadId, name)
    return file && (await file.exists()) ? file : null
  }
  const found = await visibleFile(cwd, path, webExtensions)
  return found && Bun.file(found.file)
}

export class PagePreviews {
  private previews = new Map<string, Preview>()

  open(session: Session, { cli, cwd }: Target, path: string) {
    for (const token of this.previews.keys()) this.find(token)
    const token = randomBytes(32).toString('base64url')
    this.previews.set(token, { cli, cwd, session, expires: Date.now() + lifetimeMs })
    return previewUrl(token, path)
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
    if (!pageExtensions.test(path)) return response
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
