import { promisify } from 'node:util'
import { execFile } from 'node:child_process'
import type { Catalog, Model } from '../shared/project'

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

async function discover(command: string[], parse: (output: string) => Model[], fallback: Model) {
  try {
    const { stdout } = await run(command[0]!, command.slice(1), {
      timeout: 10000,
      maxBuffer: 8 * 1024 * 1024,
    })
    const models = parse(stdout)
    if (models.length)
      return models.sort((a, b) => Number(b.id === fallback.id) - Number(a.id === fallback.id))
  } catch {
    // Keep the existing launch preset available when the CLI is offline.
  }
  return [fallback]
}

async function loadCatalog(): Promise<Catalog> {
  const [codex, agy] = await Promise.all([
    discover(['codex', 'debug', 'models'], codexModels, {
      id: 'gpt-6-luna',
      name: 'gpt-6-luna',
      efforts: ['medium'],
      defaultEffort: 'medium',
    }),
    discover(['agy', 'models'], agyModels, {
      id: 'gemini-4-hydrogen',
      name: 'Gemini 4 Hydrogen',
      efforts: ['medium'],
      defaultEffort: 'medium',
    }),
  ])
  return {
    codex,
    agy,
    claude: ['Haiku', 'Sonnet', 'Opus'].map((name) => ({
      id: name.toLowerCase(),
      name,
      efforts: name === 'Haiku' ? levels.slice(0, 3) : levels,
      defaultEffort: 'high',
    })),
  }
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
