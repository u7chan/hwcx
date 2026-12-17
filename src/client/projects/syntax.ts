import Prism from './prism'

type Kind =
  | 'comment'
  | 'keyword'
  | 'string'
  | 'literal'
  | 'key'
  | 'function'
  | 'type'
  | 'inserted'
  | 'deleted'

export type Token = { text: string; kind?: Kind }

const maxHighlightedLineLength = 2000
const maxHighlightedLength = 500_000

const languageNames: Record<string, string> = {
  typescript: 'ts mts cts typescript',
  tsx: 'tsx',
  jsx: 'js mjs cjs jsx javascript',
  json: 'json jsonc jsonl json5 webmanifest',
  yaml: 'yml yaml',
  markup: 'html htm xml svg vue svelte',
  css: 'css',
  scss: 'scss',
  markdown: 'md markdown',
  bash: 'sh bash zsh shell bashrc zshrc profile bash_profile zprofile',
  python: 'py python',
  go: 'go',
  rust: 'rs rust',
  java: 'java',
  kotlin: 'kt kts kotlin',
  c: 'c h',
  cpp: 'cc cpp cxx hpp c++',
  csharp: 'cs csharp c#',
  ruby: 'rb ruby gemfile rakefile',
  php: 'php',
  swift: 'swift',
  sql: 'sql',
  toml: 'toml',
  ini: 'ini conf cfg editorconfig',
  docker: 'dockerfile docker',
  makefile: 'makefile make mk',
  diff: 'diff patch',
  graphql: 'graphql gql',
  lua: 'lua',
  powershell: 'ps1 powershell',
}

const kindNames: Record<Kind | 'plain', string> = {
  plain: 'interpolation plain-text script style php',
  comment: 'comment prolog doctype cdata shebang coord',
  keyword: 'keyword atrule rule important tag title',
  string: 'string char template-string attr-value regex url code',
  literal: 'number boolean constant null nil symbol unit color',
  key: 'key property attr-name variable',
  function: 'function target macro',
  type: 'class-name builtin selector annotation decorator namespace',
  inserted: 'inserted',
  deleted: 'deleted',
}

function byName<T extends string>(names: Record<T, string>) {
  const entries = Object.entries<string>(names) as [T, string][]
  return new Map(entries.flatMap(([value, list]) => list.split(' ').map((name) => [name, value])))
}

const languages = byName(languageNames)
const kinds = byName(kindNames)

export function languageNamed(name: string) {
  return languages.get(name.toLowerCase())
}

export function languageOfFile(path: string) {
  const name = path.split('/').at(-1)!
  return /^dockerfile\./i.test(name) ? 'docker' : languageNamed(name.split('.').at(-1)!)
}

function kindOf({ type, alias }: Prism.Token, outerKind?: Kind) {
  const name = [type, alias].flat().find((candidate) => kinds.has(candidate))
  if (!name) return outerKind
  const kind = kinds.get(name)!
  return kind === 'plain' ? undefined : kind
}

function tokenize(code: string, language: string) {
  const env = {
    code,
    language,
    grammar: Prism.languages[language],
    tokens: [] as Prism.TokenStream,
  }
  Prism.hooks.run('before-tokenize', env)
  env.tokens = Prism.tokenize(env.code, env.grammar)
  Prism.hooks.run('after-tokenize', env)
  return env.tokens
}

function splitIntoLines(stream: Prism.TokenStream) {
  const lines: Token[][] = [[]]
  function add(text: string, kind?: Kind) {
    for (const [i, part] of text.split('\n').entries()) {
      if (i) lines.push([])
      if (!part) continue
      const line = lines.at(-1)!
      const last = line.at(-1)
      if (last && last.kind === kind) last.text += part
      else line.push({ text: part, kind })
    }
  }
  function walk(node: Prism.TokenStream, kind?: Kind) {
    if (typeof node === 'string') add(node, kind)
    else if (Array.isArray(node)) for (const child of node) walk(child, kind)
    else walk(node.content, kindOf(node, kind))
  }
  walk(stream)
  return lines
}

export function highlightLines(lines: string[], language?: string): Token[][] {
  const plain = () => lines.map((text) => [{ text }])
  if (!language) return plain()
  const tooLong = (line: string) => line.length > maxHighlightedLineLength
  const code = lines.map((line) => (tooLong(line) ? '' : line)).join('\n')
  if (code.length > maxHighlightedLength) return plain()
  const highlighted = splitIntoLines(tokenize(code, language))
  return lines.map((text, i) => (tooLong(text) ? [{ text }] : highlighted[i]))
}
