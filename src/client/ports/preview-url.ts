import type { PreviewPorts } from '../../shared/ports'

export function previewUrl(port: number, templates: string[], hostname = location.hostname) {
  const sameHost = templates.find(
    (template) => URL.parse(template.replaceAll('{port}', String(port)))?.hostname === hostname,
  )
  const template = sameHost ?? templates[0] ?? `http://${hostname}:{port}`
  return template.replaceAll('{port}', String(port))
}

export function messagePreviewUrl(url: URL, config: PreviewPorts | null, hostname: string) {
  if (!config?.range || !url.port || url.username || url.password) return
  const port = Number(url.port)
  if (port < config.range.first || port > config.range.last) return
  const preview = URL.parse(previewUrl(port, config.urls, hostname))
  if (!preview || !['http:', 'https:'].includes(preview.protocol)) return
  preview.pathname = preview.pathname.replace(/\/$/, '') + url.pathname
  if (!preview.search) preview.search = url.search
  else {
    const templateKeys = new Set(preview.searchParams.keys())
    for (const [key, value] of url.searchParams) {
      if (!templateKeys.has(key)) preview.searchParams.append(key, value)
    }
  }
  if (url.hash) preview.hash = url.hash
  return preview.href
}
