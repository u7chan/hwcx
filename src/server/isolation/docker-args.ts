export const confinement = [
  ...['--network', 'none', '--read-only', '--tmpfs', '/tmp:mode=1777'],
  ...['--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--pids-limit', '512'],
  ...['--user', `${process.getuid!()}:${process.getgid!()}`],
]

export function mount(source: string, target: string, { writable = false } = {}) {
  const fields = ['type=bind', `source=${source}`, `target=${target}`]
  if (!writable) fields.push('readonly')
  return ['--mount', fields.map((field) => `"${field.replaceAll('"', '""')}"`).join(',')]
}

export function environment(values: Record<string, string>) {
  return Object.entries(values).flatMap(([name, value]) => ['-e', `${name}=${value}`])
}
