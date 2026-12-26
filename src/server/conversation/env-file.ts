import { randomUUID } from 'node:crypto'
import {
  appendFile,
  chmod,
  lstat,
  mkdir,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import {
  type EnvEntry,
  type EnvFile,
  envExampleNames,
  envKeyPattern,
  isEnvPath,
} from '../../shared/env-file'
import { maxTextPreviewBytes } from '../../shared/previews'
import { isCredentialFile } from './credential-files'
import { gitOutput, isHidden } from './workspace-tree'

export class EnvFileError extends Error {
  constructor(
    readonly status: 400 | 404 | 409 | 413,
    message: string,
  ) {
    super(message)
  }
}

type Quote = '' | "'" | '"' | '`'
type Assignment = {
  line: number
  key: string
  prefix: string
  value: string
  quote: Quote
  suffix: string
  multiline: boolean
}

const assignmentPattern = /^(\uFEFF?\s*(?:export\s+)?([A-Za-z_][\w.-]*)\s*=[^\S\r\n]*)(.*?)(\r?)$/
const quotedPattern = /^(["'`])((?:\\.|(?!\1).)*)\1(\s*(?:#.*)?)$/
const unquotedPattern = /^(.*?)(\s+#.*|\s*)$/

function closingLine(lines: string[], start: number, source: string) {
  const quote = source[0]!
  if (source.indexOf(quote, 1) > 0) return start
  const end = lines.findIndex((line, index) => index > start && line.includes(quote))
  return end < 0 ? start : end
}

function parseAssignments(lines: string[]) {
  const assignments = new Map<string, Assignment>()
  for (let line = 0; line < lines.length; line++) {
    const [, prefix, key, source, carriageReturn] = lines[line]!.match(assignmentPattern) ?? []
    if (prefix === undefined || key === undefined || source === undefined) continue
    const assignment = { line, key, prefix, multiline: false }
    const quoted = source.match(quotedPattern)
    if (quoted) {
      const [, quote, value, comment] = quoted
      assignments.set(key, {
        ...assignment,
        value: value!,
        quote: quote as Quote,
        suffix: comment! + carriageReturn,
      })
    } else if (/^["'`]/.test(source)) {
      assignments.set(key, { ...assignment, value: '', quote: '', suffix: '', multiline: true })
      line = closingLine(lines, line, source)
    } else {
      const [, value, comment] = source.startsWith('#')
        ? ['', '', ' ' + source]
        : source.match(unquotedPattern)!
      assignments.set(key, {
        ...assignment,
        value: value!,
        quote: '',
        suffix: comment! + carriageReturn,
      })
    }
  }
  return assignments
}

function fitsQuote(value: string, quote: Quote) {
  if (quote === '') return /^[\w./:@%+,=~-]*$/.test(value)
  if (quote === "'") return !value.includes("'") && !value.endsWith('\\')
  return quote === '"' && !/["$`]|\\$/.test(value)
}

function quotedValue(value: string, current?: Assignment) {
  const expandsVariables = current && current.quote !== "'" && /\$\{?\w/.test(current.value)
  const literal = expandsVariables ? value.replace(/\$(?:\{\w+\}|\w+)/g, '') : value
  const quotes: Quote[] = [...(current ? [current.quote] : []), '', "'", '"']
  const quote = quotes.find((candidate) => fitsQuote(literal, candidate))
  if (quote === undefined)
    throw new EnvFileError(400, '引用符と記号の組み合わせが複雑なため、この値は保存できません')
  return quote + value + quote
}

function withValues(text: string, values: EnvEntry[]) {
  const lines = text.split('\n')
  const assignments = parseAssignments(lines)
  const added: string[] = []
  for (const { key, value = '' } of values) {
    const current = assignments.get(key)
    if (current?.multiline) throw new EnvFileError(400, '複数行の値は編集できません')
    if (current) lines[current.line] = current.prefix + quotedValue(value, current) + current.suffix
    else if (!envKeyPattern.test(key)) throw new EnvFileError(400, 'キー名を確認してください')
    else added.push(`${key}=${quotedValue(value)}`)
  }
  if (!added.length) return lines.join('\n')
  const lineEnd = text.includes('\r\n') ? '\r\n' : '\n'
  const kept = lines.join('\n')
  const separator = !kept || kept.endsWith('\n') ? '' : lineEnd
  return kept + separator + added.join(lineEnd) + lineEnd
}

async function envLocation(cwd: string, path: string) {
  const notFound = new EnvFileError(404, 'ファイルが見つかりません')
  const name = basename(path)
  if (!isEnvPath(path) || !isCredentialFile(name)) throw notFound
  const root = await realpath(cwd)
  const folder = await realpath(dirname(resolve(root, path))).catch(() => {
    throw notFound
  })
  const inside = folder === root || folder.startsWith(root + sep)
  if (!inside || isHidden(relative(root, folder))) throw notFound
  return { folder, file: join(folder, name) }
}

async function readRegularFile(file: string) {
  const info = await lstat(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null
    throw error
  })
  if (!info) return null
  if (!info.isFile())
    throw new EnvFileError(400, 'シンボリックリンクなど、通常のファイルではないため編集できません')
  if (info.size > maxTextPreviewBytes)
    throw new EnvFileError(413, '1MBを超えるため、編集できません')
  try {
    const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
    return {
      text: decoder.decode(await Bun.file(file).bytes()),
      version: `${info.ino}-${info.size}-${info.mtimeMs}`,
      mode: info.mode & 0o777,
    }
  } catch (error) {
    if (error instanceof TypeError)
      throw new EnvFileError(400, 'UTF-8 ではないため、編集できません')
    throw error
  }
}

async function exampleText(folder: string) {
  for (const name of envExampleNames) {
    const example = await readRegularFile(join(folder, name))
    if (example) return example.text
  }
  return ''
}

export async function exampleKeys(folder: string) {
  const text = await exampleText(folder).catch(() => '')
  return [...parseAssignments(text.split('\n')).keys()].filter((key) => envKeyPattern.test(key))
}

function isIgnored(folder: string, file: string) {
  return Bun.spawnSync(['git', 'check-ignore', '-q', '--', file], {
    cwd: folder,
    stdout: 'ignore',
    stderr: 'ignore',
  }).success
}

async function locateInGit(folder: string, ...query: string[]) {
  const output = await gitOutput(folder, 'rev-parse', '--path-format=absolute', ...query)
  return output.toString().replace(/\n$/, '')
}

async function excludeFromLocalGit(folder: string, name: string) {
  const path = (await locateInGit(folder, '--show-prefix')) + name
  if (/\p{Cc}/u.test(path))
    throw new EnvFileError(400, '改行などの制御文字を含む場所には作成できません')
  const pattern = '/' + path.replace(/[\\*?[ ]/g, '\\$&')
  const excludeFile = await locateInGit(folder, '--git-path', 'info/exclude')
  const text = await readFile(excludeFile, 'utf8').catch(() => '')
  if (text.split('\n').includes(pattern)) return
  await mkdir(dirname(excludeFile), { recursive: true })
  await appendFile(excludeFile, (text && !text.endsWith('\n') ? '\n' : '') + pattern + '\n')
}

export async function readEnvFile(cwd: string, path: string): Promise<EnvFile> {
  const { folder, file } = await envLocation(cwd, path)
  const current = await readRegularFile(file)
  const text = current?.text ?? (await exampleText(folder))
  const entries = Array.from(
    parseAssignments(text.split('\n')).values(),
    ({ key, value, multiline }): EnvEntry => {
      if (multiline) return { key, multiline }
      return current && value ? { key } : { key, value }
    },
  )
  return { version: current?.version ?? null, ignored: isIgnored(folder, file), entries }
}

export async function readEnvValue(cwd: string, path: string, key: string) {
  const { file } = await envLocation(cwd, path)
  const current = await readRegularFile(file)
  const assignment = current && parseAssignments(current.text.split('\n')).get(key)
  if (!assignment || assignment.multiline)
    throw new EnvFileError(404, 'キーが見つかりません。再読み込みしてください')
  return assignment.value
}

const privateMode = 0o600

export async function writeEnvFile(
  cwd: string,
  path: string,
  { version, values }: { version: string | null; values: EnvEntry[] },
) {
  const { folder, file } = await envLocation(cwd, path)
  const current = await readRegularFile(file)
  if ((current?.version ?? null) !== version) throw new EnvFileError(409, 'ほかで変更されています')
  const text = withValues(current?.text ?? (await exampleText(folder)), values)
  if (!current && !isIgnored(folder, file)) await excludeFromLocalGit(folder, basename(file))
  const temporary = `${file}.${randomUUID()}.tmp`
  try {
    await writeFile(temporary, text, { flag: 'wx', mode: privateMode })
    await chmod(temporary, current?.mode ?? privateMode)
    await rename(temporary, file)
  } catch (error) {
    await rm(temporary, { force: true })
    throw error
  }
  return readEnvFile(cwd, path)
}

export async function deleteEnvFile(cwd: string, path: string) {
  const { file } = await envLocation(cwd, path)
  if (!(await readRegularFile(file))) throw new EnvFileError(404, 'ファイルが見つかりません')
  await rm(file)
}
