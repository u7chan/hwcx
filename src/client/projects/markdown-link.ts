export function markdownTarget(source: string, href: string, root = '') {
  const url = root ? href.replace(/^file:\/\/(?=\/)/i, '') : href
  if (/^[a-z][\w+.-]*:/i.test(url)) return
  const [location, ...fragments] = url.split('#')
  try {
    let anchor = decodeURIComponent(fragments.join('#'))
    let path = decodeURIComponent(location.split('?')[0])
    if (path.startsWith('/')) {
      const base = root.replace(/\/+$/, '') + '/'
      if (base === '/' || !path.startsWith(base)) return
      const [, file, start, end] =
        /^(.*?)(?::([1-9]\d*)(?::\d+)?(?:-([1-9]\d*)(?::\d+)?)?)?$/.exec(path.slice(base.length)) ??
        []
      if (!file) return
      path = file
      if (start) anchor ||= end ? `L${start}-L${end}` : `L${start}`
    }
    if (!source && /(?:\/(?:\.{1,2})?|:\d+(?::\d+)?(?:-\d+(?::\d+)?)?)$/.test(path)) return
    if (!path) return { path: source, anchor }
    if (source.startsWith('/') || path.startsWith('/') || /[\\\p{Cc}]/u.test(path)) return
    const parts = source.split('/').slice(0, -1)
    for (const part of path.split('/')) {
      if (part === '..') {
        if (!parts.length) return
        parts.pop()
      } else if (part && part !== '.') parts.push(part)
    }
    if (parts.length) return { path: parts.join('/'), anchor }
  } catch {
    return
  }
}

export function lineRange(anchor = '') {
  const match = /^L([1-9]\d*)(?:-L([1-9]\d*))?$/.exec(anchor)
  if (!match) return
  const start = Number(match[1])
  const end = Number(match[2] ?? match[1])
  if (Number.isSafeInteger(end) && start <= end) return { start, end }
}
