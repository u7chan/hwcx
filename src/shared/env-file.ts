export type EnvEntry = { key: string; value?: string; multiline?: boolean }

export type EnvFile = {
  version: string | null
  ignored: boolean
  entries: EnvEntry[]
}

export const envKeyPattern = /^[A-Za-z_][A-Za-z0-9_]*$/

export function isEnvPath(path: string) {
  return /(?:^|\/)\.env(?:\.[^/]+)?$/.test(path)
}

const exampleSuffixes = ['example', 'sample', 'template', 'dist']

export const envExampleNames = exampleSuffixes.map((suffix) => '.env.' + suffix)
