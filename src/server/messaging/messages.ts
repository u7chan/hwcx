import { readSettings, writeSettings } from '../settings'
import { resumableCodexThread } from '../providers/codex'
import type { Target } from '../projects/agents'
import type { SendApproval } from '../../shared/messaging'
import { findTarget, projectList } from '../projects/agents'
import type { HistoryEvents } from '../conversation/events'
import { findTerminal } from '../terminal/terminal'
import { sendMessage } from '../terminal/messages'

export function destinations(dir: string) {
  return projectList(dir).flatMap((project) =>
    project.agents.map(({ id, name, provider }) => ({
      id,
      name,
      provider,
      project: project.name,
      projectId: project.id,
    })),
  )
}

export class AgentMessages {
  private pending = new Map<
    string,
    { key: string; request: SendApproval; finish: (allow: boolean) => void }
  >()
  constructor(
    private dir: string,
    private events: HistoryEvents,
    private find = findTerminal,
    private send = sendMessage,
  ) {}

  current() {
    return this.pending.values().next().value?.request ?? null
  }

  decide(id: string, allow: boolean) {
    this.pending.get(id)?.finish(allow)
  }

  private async sessionId(source: Target) {
    const prefix = (await this.find(source))?.threadPrefix
    if (prefix && source.cli === 'codex' && prefix.length < 36)
      return resumableCodexThread(prefix, source.cwd)
    return prefix
  }

  private confirm(key: string, request: SendApproval, signal: AbortSignal) {
    return new Promise<boolean>((resolve) => {
      const cancel = () => finish(false)
      const finish = (allow: boolean) => {
        clearTimeout(timer)
        signal.removeEventListener('abort', cancel)
        this.pending.delete(request.id)
        this.events.changed()
        resolve(allow)
      }
      const timer = setTimeout(cancel, 50000)
      this.pending.set(request.id, { key, request, finish })
      signal.addEventListener('abort', cancel, { once: true })
      this.events.changed()
      if (signal.aborted) cancel()
    })
  }

  async deliver(sender: string, id: string, text: string, signal: AbortSignal) {
    if (
      sender === id ||
      typeof text !== 'string' ||
      !text.trim() ||
      text.length > 16000 ||
      /[\p{Cc}]/u.test(text.replaceAll(/[\r\n\t]/g, ''))
    )
      return 'invalid'
    const agents = destinations(this.dir)
    const from = agents.find((a) => a.id === sender)
    const to = agents.find((a) => a.id === id)
    const source = findTarget(this.dir, sender)
    const target = findTarget(this.dir, id)
    if (!from || !to || !source || !target) return 'unavailable'
    const session = await this.sessionId(source)
    const recipient = await this.find(target)
    if (!session || !recipient) return 'unavailable'
    const key = JSON.stringify([sender, session, to.projectId])
    const path = this.dir + '/messaging/' + sender + '/approvals.json'
    const needsApproval =
      from.projectId !== to.projectId && !readSettings<string[]>(path, []).includes(key)
    if (needsApproval) {
      if (Array.from(this.pending.values()).some((item) => item.key === key))
        return 'approval_pending'
      const approved = await this.confirm(
        key,
        {
          id: crypto.randomUUID(),
          from: from.project + ' / ' + from.name,
          to: to.project + ' / ' + to.name,
          project: to.project,
          text,
        },
        signal,
      )
      if (!approved) return 'denied'
    }
    if (
      (await this.sessionId(source)) !== session ||
      !findTarget(this.dir, id) ||
      !findTarget(this.dir, sender)
    )
      return 'changed'
    if (signal.aborted) return 'cancelled'
    if (needsApproval) writeSettings(path, [...readSettings<string[]>(path, []), key])
    return this.send(
      '[hwcx agent ' + sender + ']\n' + text,
      this.events,
      recipient.threadPrefix,
      target,
    )
  }
}
