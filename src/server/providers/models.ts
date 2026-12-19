import { promisify } from 'node:util'
import { execFile } from 'node:child_process'
import type { Catalog, Model } from '../../shared/project'

const run = promisify(execFile)
const levels = ['low', 'medium', 'high', 'xhigh', 'max']

export function agyModels(output: string) {
  const models = new Map<string, Model>()
  for (const line of output.split('\n')) {
    const [slug, label] = line.trim().split('\t')
    if (!slug || !label) continue
    const effort = levels.find((level) => slug.endsWith('-' + level))
    const id = effort ? slug.slice(0, -effort.length - 1) : slug
    if (id !== 'gemini-helium' && !/^gemini-\d[a-z0-9.-]*$/.test(id)) continue
    const name = effort ? label.replace(/ \(\w+\)$/, '') : label
    const model = models.get(id) ?? { id, name, efforts: [] as string[] }
    if (effort) model.efforts.push(effort)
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

export function codexModels(output: string): Model[] {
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
  return listed
    .filter(
      (m, index) => listed.findIndex((n) => codexFamily(n.slug) === codexFamily(m.slug)) === index,
    )
    .map((m) => ({
      id: m.slug,
      name: m.display_name.replaceAll(' ', '-'),
      efforts: m.supported_reasoning_levels.map((e) => e.effort),
      defaultEffort: m.default_reasoning_level,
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

export function claudeModels(output: string): Model[] {
  for (const line of output.trim().split('\n')) {
    const message = JSON.parse(line)
    if (message.type !== 'control_response' || message.response?.request_id !== 'models') continue
    const models: { value: string; displayName: string; supportedEffortLevels?: string[] }[] =
      message.response.response.models
    return models
      .filter((m) => isLatestAlias(m.value))
      .sort((a, b) => claudeGrade(a.value) - claudeGrade(b.value))
      .map((m) => {
        const efforts = m.supportedEffortLevels ?? []
        return {
          id: m.value,
          name: m.displayName,
          efforts,
          defaultEffort: efforts.includes('high') ? 'high' : efforts[0],
        }
      })
  }
  return []
}

async function discover(command: string[], parse: (output: string) => Model[], input?: string) {
  try {
    const process = run(command[0]!, command.slice(1), {
      timeout: 10000,
      maxBuffer: 8 * 1024 * 1024,
    })
    process.child.stdin?.end(input)
    const { stdout } = await process
    return parse(stdout)
  } catch {
    return []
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

async function loadCatalog(): Promise<Catalog> {
  const [codex, agy, claude] = await Promise.all([
    discover(['codex', 'debug', 'models'], codexModels),
    discover(['agy', 'models'], agyModels),
    discover(claudeInitializeOnlyCommand, claudeModels, claudeInitializeRequest),
  ])
  return { codex, agy, claude }
}

let catalog: Promise<Catalog> | undefined
let expires = 0
export function getCatalog() {
  if (!catalog || Date.now() >= expires) {
    catalog = loadCatalog()
    expires = Date.now() + 300000
  }
  return catalog
}
