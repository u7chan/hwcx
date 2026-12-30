import type { DisplayedMessage } from './command-output'

type Permissions = {
  readOrder: number
  conversation: string | undefined
  texts: Map<string, string>
  paths: Map<string, ReadonlySet<string>>
}

export class TemporaryFiles {
  private permissions = new Map<string, Permissions>()
  private latestReadOrder = 0

  constructor(private currentSession: (agentId: string) => Promise<string | undefined>) {}

  startReading() {
    return ++this.latestReadOrder
  }

  follow(
    agentId: string,
    readOrder: number,
    conversation?: string,
    messages: Pick<DisplayedMessage, 'id' | 'role' | 'text'>[] = [],
  ) {
    const known = this.permissions.get(agentId)
    if (known && known.readOrder > readOrder) return
    const texts = new Map<string, string>()
    for (const { id, role, text } of messages) if (role === 'assistant') texts.set(id, text)
    const kept = known?.conversation === conversation ? [...(known?.paths ?? [])] : []
    const paths = new Map(kept.filter(([id]) => texts.get(id) === known?.texts.get(id)))
    this.permissions.set(agentId, { readOrder, conversation, texts, paths })
  }

  allow(
    agentId: string,
    conversation: string,
    { id, text }: Pick<DisplayedMessage, 'id' | 'text'>,
    paths: ReadonlySet<string>,
  ) {
    const known = this.permissions.get(agentId)
    if (!paths.size || known?.conversation !== conversation || known.texts.get(id) !== text) return
    known.paths.set(id, paths)
  }

  async allowedPaths(agentId: string | undefined, path: string) {
    if (!agentId || !path.startsWith('/tmp/')) return
    const session = await this.currentSession(agentId).catch(() => undefined)
    const known = this.permissions.get(agentId)
    if (!session || !known?.conversation?.startsWith(session)) return
    return new Set([...known.paths.values()].flatMap((paths) => [...paths]))
  }
}
