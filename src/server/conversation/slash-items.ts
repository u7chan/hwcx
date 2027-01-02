import type { SlashItem } from '../../shared/slash-items'
import type { Target } from '../projects/agents'
import { providerOf } from '../providers/providers'

const lifetimeMs = 5 * 60_000

const hwcxItems: SlashItem[] = [
  { name: 'new', description: '新しい会話を始める', insertText: '/new', group: 'command' },
  {
    name: 'compact',
    description: 'コンテキストを圧縮する',
    insertText: '/compact',
    group: 'command',
  },
]
const namesHandledByHwcx = ['new', 'clear', 'compact', 'resume']

type Agent = Pick<Target, 'id' | 'cli' | 'cwd' | 'isolation' | 'skillsDisabled'>
type ReadItems = (cwd: string, dir: string) => Promise<SlashItem[]>

function withoutSkills(items: SlashItem[]) {
  return items.filter(({ group }) => group !== 'skill')
}

export class SlashItems {
  private readonly cached = new Map<string, { items: SlashItem[]; expiresAt: number }>()
  private readonly reading = new Map<string, Promise<SlashItem[]>>()

  constructor(
    private readonly dir: string,
    private readonly readerOf: (agent: Agent) => ReadItems | undefined = (agent) =>
      providerOf(agent).readSlashItems,
    private readonly now = Date.now,
  ) {}

  async list(agent: Agent) {
    const read = this.readerOf(agent)
    const listsOnlySkills = agent.cli === 'codex'
    if (!read || (agent.skillsDisabled && listsOnlySkills)) return hwcxItems
    const listed = (items: SlashItem[]) => [
      ...hwcxItems,
      ...(agent.skillsDisabled ? withoutSkills(items) : items),
    ]
    try {
      return listed(await this.latest(agent, read))
    } catch (error) {
      const outdated = this.cached.get(cacheKey(agent))
      if (!outdated) throw error
      console.error('slash items', agent.cli, error)
      return listed(outdated.items)
    }
  }

  async offers(agent: Agent, name: string) {
    const read = this.readerOf(agent)
    if (!read || namesHandledByHwcx.includes(name)) return false
    const isListed = (items: SlashItem[] = []) => items.some((item) => item.name === name)
    return (
      isListed(this.cached.get(cacheKey(agent))?.items) || isListed(await this.latest(agent, read))
    )
  }

  forget(agent: Agent) {
    this.cached.delete(cacheKey(agent))
    this.reading.delete(cacheKey(agent))
  }

  private async latest(agent: Agent, read: ReadItems) {
    const key = cacheKey(agent)
    const cached = this.cached.get(key)
    if (cached && this.now() < cached.expiresAt) return cached.items
    const running = this.reading.get(key)
    if (running) return running
    const reading = read(agent.cwd, this.dir).then((items) =>
      items.filter(
        ({ name, insertText }) => !insertText.startsWith('/') || !namesHandledByHwcx.includes(name),
      ),
    )
    this.reading.set(key, reading)
    try {
      const items = await reading
      if (this.reading.get(key) === reading)
        this.cached.set(key, { items, expiresAt: this.now() + lifetimeMs })
      return items
    } finally {
      if (this.reading.get(key) === reading) this.reading.delete(key)
    }
  }
}

function cacheKey({ cli, cwd }: Agent) {
  return cli + ':' + cwd
}
