import { promisify } from 'node:util'
import { execFile } from 'node:child_process'
import { defaultModels, type Catalog, type Model } from '../../shared/project'

const run = promisify(execFile)
const levels = ['low', 'medium', 'high', 'xhigh', 'max']

export function agyModels(output: string) {
  const models = new Map<string, Model>()
  for (const line of output.split('\n')) {
    const [slug, label] = line.trim().split('\t')
    if (!slug || !label || !/^[a-z0-9.-]+$/.test(slug)) continue
    const effort = levels.find((level) => slug.endsWith('-' + level))
    const id = effort ? slug.slice(0, -effort.length - 1) : slug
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

export function codexModels(output: string): Model[] {
  const { models } = JSON.parse(output) as {
    models: {
      slug: string
      visibility: string
      default_reasoning_level: string
      supported_reasoning_levels: { effort: string }[]
    }[]
  }
  return models
    .filter((m) => m.visibility === 'list')
    .map((m) => ({
      id: m.slug,
      name: m.slug,
      efforts: m.supported_reasoning_levels.map((e) => e.effort),
      defaultEffort: m.default_reasoning_level,
    }))
}

export function claudeModels(output: string): Model[] {
  for (const line of output.trim().split('\n')) {
    const message = JSON.parse(line)
    if (message.type !== 'control_response' || message.response?.request_id !== 'models') continue
    const models: { value: string; displayName: string; supportedEffortLevels?: string[] }[] =
      message.response.response.models
    return models
      .filter((m) => m.value !== 'default')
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

async function discover(
  command: string[],
  parse: (output: string) => Model[],
  fallback: Model,
  input?: string,
) {
  try {
    const process = run(command[0]!, command.slice(1), {
      timeout: 10000,
      maxBuffer: 8 * 1024 * 1024,
    })
    process.child.stdin?.end(input)
    const { stdout } = await process
    const models = parse(stdout)
    if (models.length) return models
  } catch {
    // Keep the existing launch preset available when the CLI is offline.
  }
  return [fallback]
}

async function loadCatalog(): Promise<Catalog> {
  const [codex, agy, claude] = await Promise.all([
    discover(['codex', 'debug', 'models'], codexModels, {
      id: defaultModels.codex,
      name: defaultModels.codex,
      efforts: ['medium'],
      defaultEffort: 'medium',
    }),
    discover(['agy', 'models'], agyModels, {
      id: defaultModels.agy,
      name: 'Gemini 4 Hydrogen',
      efforts: ['medium'],
      defaultEffort: 'medium',
    }),
    // Request only the SDK initialization metadata, without starting a model turn.
    discover(
      [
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
      ],
      claudeModels,
      { id: defaultModels.claude, name: 'Haiku', efforts: [] },
      JSON.stringify({
        type: 'control_request',
        request_id: 'models',
        request: { subtype: 'initialize' },
      }) + '\n',
    ),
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
