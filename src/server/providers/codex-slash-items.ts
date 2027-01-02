import type { SlashItem } from '../../shared/slash-items'
import { withCodex } from './codex'

type CodexSkill = {
  name: string
  description: string
  enabled: boolean
  scope: string
  interface?: { shortDescription?: string | null } | null
}

const pluginsLoadedWithinMs = 2000

export function readCodexSlashItems(
  cwd: string,
  { command, waitMs = pluginsLoadedWithinMs }: { command?: string[]; waitMs?: number } = {},
) {
  return withCodex(
    async (call, notified): Promise<SlashItem[]> => {
      await Promise.race([notified('skills/changed'), Bun.sleep(waitMs)])
      const { data } = await call<{ data: { skills: CodexSkill[] }[] }>('skills/list', {
        cwds: [cwd],
      })
      return data
        .flatMap(({ skills }) => skills)
        .filter(({ enabled }) => enabled)
        .map(({ name, description, scope, interface: shown }) => ({
          name,
          description: shown?.shortDescription || description,
          insertText: `$${name} `,
          group: scope === 'system' ? 'builtin' : 'skill',
        }))
    },
    { cwd, command },
  )
}
