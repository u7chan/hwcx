import { createRoot } from 'hono/jsx/dom/client'
import { formatClock, formatDateTime } from './clock'
import type { HistoryMessage } from './history-store'
import { messageRows } from './message-rows'
import './conversation-export.css'

const contentPolicy = "default-src 'none'; img-src data:; style-src 'unsafe-inline'"

function renderedConversation(
  title: string,
  messages: HistoryMessage[],
  showTools: boolean,
  workspacePath: string,
  exportedAtMs: number,
) {
  const container = document.createElement('div')
  const root = createRoot(container)
  root.render(
    <main class="conversation-export">
      <header>
        <h1>{title}</h1>
        <small>{formatDateTime(exportedAtMs)} に保存</small>
      </header>
      {messageRows(messages, { showTools, workspacePath })}
    </main>,
  )
  const page = document.implementation.createHTMLDocument(title)
  page.body.append(page.importNode(container.firstElementChild!, true))
  root.unmount()
  return page
}

function showDates(page: Document, messages: HistoryMessage[]) {
  const times = new Map(messages.map(({ id, timestampMs }) => [id, timestampMs]))
  for (const article of page.querySelectorAll<HTMLElement>('[data-item-id]')) {
    const timestampMs = times.get(article.dataset.itemId!)
    const label = article.querySelector('.message-meta small')
    if (timestampMs != null && label)
      label.textContent = label.textContent!.replace(
        formatClock(timestampMs),
        formatDateTime(timestampMs),
      )
  }
}

function removeControls(page: Document) {
  for (const element of page.querySelectorAll(
    '.copy-button, .image-viewer, .model-panel, .file-icon, .user-text-toggle, .link-action, .message-audio audio, .exchange-peer svg',
  ))
    element.remove()
  for (const text of page.querySelectorAll('.user-text')) text.removeAttribute('style')
  for (const path of page.querySelectorAll('.middle-ellipsis')) {
    path.textContent = path.firstElementChild!.textContent
    path.classList.remove('middle-ellipsis')
  }
  for (const thumbnail of page.querySelectorAll('.thumbnail'))
    thumbnail.replaceWith(...thumbnail.childNodes)
  for (const control of page.querySelectorAll('button, a:not([href^="http" i])')) {
    const label = page.createElement('span')
    if (!control.matches('.markdown-link, .commit-link, .agent-id-link'))
      label.className = control.className
    label.append(...control.childNodes)
    control.replaceWith(label)
  }
}

function imageName(source: string) {
  const { pathname, searchParams } = new URL(source, location.origin)
  return (searchParams.get('path') ?? decodeURIComponent(pathname)).split('/').at(-1)
}

export async function conversationHtml({
  title,
  messages,
  showTools,
  workspacePath,
  exportedAtMs,
  styles,
  loadImage,
}: {
  title: string
  messages: HistoryMessage[]
  showTools: boolean
  workspacePath: string
  exportedAtMs: number
  styles: string
  loadImage: (source: string) => Promise<string | null>
}) {
  const page = renderedConversation(title, messages, showTools, workspacePath, exportedAtMs)
  showDates(page, messages)
  removeControls(page)

  const images = [...page.querySelectorAll('img')]
  const sources = [...new Set(images.map((image) => image.getAttribute('src')!))]
  const contents = new Map(
    await Promise.all(sources.map(async (source) => [source, await loadImage(source)] as const)),
  )
  const placeholder = crypto.getRandomValues(new Uint32Array(4)).join('-')
  const embedded: string[] = []
  for (const image of images) {
    const source = image.getAttribute('src')!
    const content = contents.get(source)
    if (content) {
      image.removeAttribute('loading')
      image.src = placeholder
      embedded.push(content)
      continue
    }
    const notice = page.createElement('span')
    notice.className = 'missing-image'
    notice.textContent = `画像を取得できませんでした（${imageName(source)}）`
    image.replaceWith(notice)
  }

  const { lang, dataset } = document.documentElement
  page.documentElement.lang = lang
  if (dataset.palette) page.documentElement.dataset.palette = dataset.palette
  const charset = page.createElement('meta')
  charset.setAttribute('charset', 'utf-8')
  const policy = page.createElement('meta')
  policy.httpEquiv = 'Content-Security-Policy'
  policy.content = contentPolicy
  const viewport = page.createElement('meta')
  viewport.name = 'viewport'
  viewport.content = 'width=device-width, initial-scale=1'
  const style = page.createElement('style')
  style.textContent = styles
  page.head.prepend(charset, policy, viewport)
  page.head.append(style)

  const parts = ('<!DOCTYPE html>\n' + page.documentElement.outerHTML).split(placeholder)
  return new Blob(
    parts.flatMap((part, index) => [part, embedded[index] ?? '']),
    { type: 'text/html' },
  )
}
