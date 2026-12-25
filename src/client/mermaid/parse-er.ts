import { labelLines } from './label'
import { statements, stylingStatement } from './statements'

export type Cardinality = { optional: boolean; many: boolean }
export type Entity = { id: string; label: string[]; attributes: string[][] }
export type Relation = {
  from: string
  to: string
  fromCardinality: Cardinality
  toCardinality: Cardinality
  dashed: boolean
  label: string[]
}
export type EntityRelations = { horizontal: boolean; entities: Entity[]; relations: Relation[] }

const name = String.raw`("[^"]+"|[\p{L}\p{N}_][\p{L}\p{N}_-]*)`
const relationLine = new RegExp(
  String.raw`^${name}\s*(\|o|\|\||\}o|\}\|)(--|\.\.)(o\||\|\||o\{|\|\{)\s*${name}\s*(?::\s*(.*))?$`,
  'u',
)
const entityLine = new RegExp(String.raw`^${name}(?:\s*\[(.+?)\])?\s*(\{\s*\}?)?$`, 'u')
const attributeLine =
  /^(\S+)\s+(\S+?)(?:\s+((?:PK|FK|UK)(?:\s*,\s*(?:PK|FK|UK))*))?(?:\s+"([^"]*)")?$/

function cardinality(mark: string): Cardinality {
  return { optional: mark.includes('o'), many: /[{}]/.test(mark) }
}

function unquoted(text: string) {
  return text.replace(/^"(.*)"$/, '$1')
}

export function parseEr(text: string): EntityRelations | undefined {
  const [first, ...lines] = statements(text, { quotes: true })
  if (first !== 'erDiagram') return
  const entities = new Map<string, Entity>()
  const relations: Relation[] = []
  let horizontal = false
  let open: Entity | undefined

  function mention(source: string) {
    const id = unquoted(source)
    const entity = entities.get(id) ?? { id, label: labelLines(source), attributes: [] }
    entities.set(id, entity)
    return entity
  }

  for (const line of lines) {
    if (open) {
      if (line === '}') {
        open = undefined
        continue
      }
      const attribute = attributeLine.exec(line)
      if (!attribute) return
      open.attributes.push(attribute.slice(1).map((part) => part ?? ''))
      continue
    }
    const direction = /^direction\s+(TB|TD|LR)$/.exec(line)
    if (direction) {
      horizontal = direction[1] === 'LR'
      continue
    }
    if (stylingStatement.test(line)) continue
    const relation = relationLine.exec(line)
    if (relation) {
      const [, from, fromMark, stroke, toMark, to, label = ''] = relation
      relations.push({
        from: mention(from).id,
        to: mention(to).id,
        fromCardinality: cardinality(fromMark),
        toCardinality: cardinality(toMark),
        dashed: stroke === '..',
        label: labelLines(label),
      })
      continue
    }
    const declared = entityLine.exec(line)
    if (!declared) return
    const [, id, alias, body] = declared
    const entity = mention(id)
    if (alias) entity.label = labelLines(alias)
    if (body && !body.endsWith('}')) open = entity
  }
  if (open || !entities.size) return
  return { horizontal, entities: [...entities.values()], relations }
}
