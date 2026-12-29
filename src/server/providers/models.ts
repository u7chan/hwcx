import { promisify } from 'node:util'
import { execFile } from 'node:child_process'
import type { Catalog, Model, Provider } from '../../shared/project'
import { isCommandMissing } from '../terminal/installation'
import { agyHome, claudeHome, codexHome } from './cli-homes'

const run = promisify(execFile)
const levels = ['low', 'medium', 'high', 'xhigh', 'max']

type DiscoveredCatalog = Record<Provider, Model[] | undefined>

export function agyModels(output: string, configuredLabel?: string) {
  const models = new Map<string, Model>()
  for (const line of output.split('\n')) {
    const [slug, label] = line.trim().split('\t')
    if (!slug || !label) continue
    const effort = levels.find((level) => slug.endsWith('-' + level))
    const id = effort ? slug.slice(0, -effort.length - 1) : slug
    if (id !== 'gemini-helium' && !/^(?:gemini-\d|claude-)[a-z0-9.-]*$/.test(id)) continue
    const name = effort ? label.replace(/ \(\w+\)$/, '') : label
    const model = models.get(id) ?? { id, name, efforts: [], isDefault: false }
    if (effort) model.efforts.push(effort)
    if (label === configuredLabel) model.isDefault = true
    models.set(id, model)
  }
  return [...models.values()].map((m) => ({
    ...m,
    efforts: levels.filter((e) => m.efforts.includes(e)),
    defaultEffort: m.efforts.includes('medium') ? 'medium' : m.efforts[0],
  }))
}

function codexFamily(slug: string) {
  return slug.replace(/^gpt-[\d.]+-/, '')
}

export function codexModels(output: string, configuredModel?: string): Model[] {
  const { models } = JSON.parse(output) as {
    models: {
      slug: string
      display_name: string
      visibility: string
      default_reasoning_level: string
      supported_reasoning_levels: { effort: string }[]
    }[]
  }
  const listed = models.filter((m) => m.visibility === 'list')
  const offered = listed.filter(
    (m, index) => listed.findIndex((n) => codexFamily(n.slug) === codexFamily(m.slug)) === index,
  )
  const startupModel = configuredModel ?? offered[0]?.slug
  return offered.map((m) => ({
    id: m.slug,
    name: m.display_name.replaceAll(' ', '-'),
    efforts: m.supported_reasoning_levels.map((e) => e.effort),
    defaultEffort: m.default_reasoning_level,
    isDefault: m.slug === startupModel,
  }))
}

function isLatestAlias(value: string) {
  return value !== 'default' && !value.startsWith('claude-')
}

const claudeGrades = ['fable', 'opus', 'sonnet', 'haiku']

function claudeGrade(alias: string) {
  const grade = claudeGrades.indexOf(alias)
  return grade === -1 ? claudeGrades.length : grade
}

export function claudeModels(output: string, configuredModel?: string): Model[] {
  for (const line of output.trim().split('\n')) {
    const message = JSON.parse(line)
    if (message.type !== 'control_response' || message.response?.request_id !== 'models') continue
    const models: {
      value: string
      displayName: string
      resolvedModel?: string
      supportedEffortLevels?: string[]
    }[] = message.response.response.models
    const wanted = configuredModel?.replace(/\[\w+\]$/, '') || 'default'
    const startupModel = models.find(
      (m) => m.value === wanted || m.resolvedModel === wanted,
    )?.resolvedModel
    return models
      .filter((m) => isLatestAlias(m.value))
      .sort((a, b) => claudeGrade(a.value) - claudeGrade(b.value))
      .map((m) => {
        const efforts = m.supportedEffortLevels ?? []
        return {
          id: m.value,
          ...(m.resolvedModel ? { resolvedId: m.resolvedModel } : {}),
          name: m.displayName,
          efforts,
          defaultEffort: efforts.includes('high') ? 'high' : efforts[0],
          isDefault: !!startupModel && m.resolvedModel === startupModel,
        }
      })
  }
  return []
}

async function discover(
  command: string[],
  parse: (output: string) => Model[],
  input?: string,
): Promise<Model[] | undefined> {
  try {
    const process = run(command[0]!, command.slice(1), {
      timeout: 10000,
      maxBuffer: 8 * 1024 * 1024,
    })
    process.child.stdin?.end(input)
    const { stdout } = await process
    return parse(stdout)
  } catch (error) {
    return isCommandMissing(error) ? [] : undefined
  }
}

const claudeInitializeOnlyCommand = [
  'claude',
  '-p',
  '--verbose',
  '--input-format',
  'stream-json',
  '--output-format',
  'stream-json',
  '--no-session-persistence',
  '--tools',
  '',
  '--strict-mcp-config',
]
const claudeInitializeRequest =
  JSON.stringify({
    type: 'control_request',
    request_id: 'models',
    request: { subtype: 'initialize' },
  }) + '\n'

const configFiles = {
  claude: claudeHome + '/settings.json',
  codex: codexHome + '/config.toml',
  agy: agyHome + '/settings.json',
}

async function configuredModel(path: string, parse: (text: string) => unknown) {
  try {
    const { model } = parse(await Bun.file(path).text()) as { model?: unknown }
    return typeof model === 'string' ? model : undefined
  } catch {
    return undefined
  }
}

async function discoverCatalog(): Promise<DiscoveredCatalog> {
  const [claudeModel, codexModel, agyModel] = await Promise.all([
    configuredModel(configFiles.claude, JSON.parse),
    configuredModel(configFiles.codex, Bun.TOML.parse),
    configuredModel(configFiles.agy, JSON.parse),
  ])
  const [codex, agy, claude] = await Promise.all([
    discover(['codex', 'debug', 'models'], (output) => codexModels(output, codexModel)),
    discover(['agy', 'models'], (output) => agyModels(output, agyModel)),
    discover(
      claudeInitializeOnlyCommand,
      (output) => claudeModels(output, claudeModel),
      claudeInitializeRequest,
    ),
  ])
  return { codex, agy, claude }
}

const catalogLifetimeMs = 5 * 60_000
const failedCatalogLifetimeMs = 30_000

export function createCatalog(discoverAll = discoverCatalog, now = Date.now) {
  let catalog: Promise<Catalog> | undefined
  let expiresAt = 0

  async function load(): Promise<Catalog> {
    const { codex, claude, agy } = await discoverAll()
    if (!codex || !claude || !agy) expiresAt = now() + failedCatalogLifetimeMs
    return { codex: codex ?? [], claude: claude ?? [], agy: agy ?? [] }
  }

  return ({ allowExpired = false } = {}) => {
    if (!catalog || (!allowExpired && now() >= expiresAt)) {
      expiresAt = now() + catalogLifetimeMs
      catalog = load()
    }
    return catalog
  }
}

export const getCatalog = createCatalog()

export function offersModel(catalog: Catalog, provider: Provider, id?: string, effort?: string) {
  const model = catalog[provider].find((item) => item.id === id)
  if (!model) return false
  return model.efforts.length ? !!effort && model.efforts.includes(effort) : effort === undefined
}
