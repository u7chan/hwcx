import { messagingDir } from './config'
import { MessageQueues } from '../conversation/queue'
import { providers } from '../providers/providers'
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
  readonly queues = new MessageQueues()
  private approving = new Set<string>()
  private pending = new Map<string, { request: SendApproval; finish: (allow: boolean) => void }>()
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
    const item = this.pending.get(id)
    if (!item) return false
    item.finish(allow)
    return true
  }

  private async sessionId(source: Target) {
    const prefix = (await this.find(source))?.threadPrefix
    if (prefix && source.cli === 'codex' && prefix.length < 36)
      return resumableCodexThread(prefix, source.cwd)
    return prefix
  }

  private confirm(request: SendApproval, signal: AbortSignal) {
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
      this.pending.set(request.id, { request, finish })
      signal.addEventListener('abort', cancel, { once: true })
      this.events.changed()
      if (signal.aborted) cancel()
    })
  }

  async deliver(sender: string, destination: string, text: string, signal: AbortSignal) {
    if (
      typeof destination !== 'string' ||
      typeof text !== 'string' ||
      !text.trim() ||
      text.length > 16000 ||
      /[\p{Cc}]/u.test(text.replaceAll(/[\r\n\t]/g, ''))
    )
      return 'invalid'
    const agents = destinations(this.dir)
    const from = agents.find((a) => a.id === sender)
    const matches = agents.filter(
      (a) =>
        a.id === destination ||
        (/^[a-f0-9]{6,23}$/.test(destination) && a.id.startsWith(destination)),
    )
    if (matches.length > 1) return 'ambiguous'
    const to = matches[0]
    if (!from || !to) return 'unavailable'
    const id = to.id
    if (id === sender) return 'invalid'
    const source = findTarget(this.dir, sender)
    const target = findTarget(this.dir, id)
    if (!source || !target) return 'unavailable'
    const session = await this.sessionId(source)
    const recipient = await this.find(target)
    if (!session || !recipient) return 'unavailable'
    if (recipient.status === 'blocked') return 'blocked'
    if (
      !['idle', 'done', 'working'].includes(recipient.status ?? '') ||
      (!recipient.threadPrefix && !providers[target.cli].sendsToUnknownConversation)
    )
      return 'unavailable'
    const key = JSON.stringify([sender, session, to.projectId])
    const path = messagingDir(this.dir, sender, source.cli) + '/approvals.json'
    const needsApproval =
      from.projectId !== to.projectId && !readSettings<string[]>(path, []).includes(key)
    if (this.approving.has(key)) return 'approval_pending'
    if (needsApproval) this.approving.add(key)
    try {
      if (needsApproval) {
        const approved = await this.confirm(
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
      const message = '[hwcx agent ' + sender + ']\n' + text
      const sentAtMs = Date.now()
      const result = await this.send(message, this.events, recipient.threadPrefix, target)
      if (result !== 'sent' && result !== 'queued') return result
      if (result === 'queued') this.queues.add(id, message, sentAtMs)
      this.events.changed()
      if (needsApproval) {
        try {
          writeSettings(path, [...readSettings<string[]>(path, []), key])
        } catch {
          console.error('Failed to persist messaging approval')
        }
      }
      return result
    } finally {
      if (needsApproval) this.approving.delete(key)
    }
  }
}
