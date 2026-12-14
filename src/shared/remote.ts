export function remoteName(url: string) {
  const match =
    /^(?:https:\/\/[\w][\w.-]*(?::\d+)?\/|ssh:\/\/(?:[\w][\w.-]*@)?[\w][\w.-]*(?::\d+)?\/|[\w][\w.-]*@[\w][\w.-]*:)([\w./-]+)$/.exec(
      url,
    )
  const parts = match?.[1]?.split('/')
  if (!parts || parts.some((part) => !part || part === '.' || part === '..')) return
  const name = parts.at(-1)?.replace(/\.git$/, '')
  if (name && !name.startsWith('.')) return name
}

export function githubRepositoryUrl(url: string) {
  const match =
    /^(?:https:\/\/|ssh:\/\/git@|git@)github\.com[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(url)
  if (match) return `https://github.com/${match[1]}/${match[2]}`
}
