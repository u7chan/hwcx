const leadingChange =
  /^\s*cd[ \t]+(?:"(?!-)([^"$`\\]+)"|'(?!-)([^']+)'|([^\s;|&()<>'"\\$`*?{}[\]-][^\s;|&()<>'"\\$`*?{}[\]]*))[ \t]*&&\s*(?=\S)/

const withoutTrailingSlash = (path: string) => path.replace(/(?<=.)\/+$/, '')

export function splitLeadingDirectory(command: string, workspacePath: string) {
  const change = leadingChange.exec(command)
  if (!change) return { command }
  const directory = change[1] ?? change[2] ?? change[3]
  const rest = command.slice(change[0].length)
  return withoutTrailingSlash(directory) === workspacePath
    ? { command: rest }
    : { command: rest, directory }
}
