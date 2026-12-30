import { Database } from 'bun:sqlite'
import { existsSync, chmodSync } from 'node:fs'
import type { Message } from '../conversation/history'
import { publicAgentId, type Exchange } from '../../shared/messaging'

type Delivery = {
  id: string
  kind: Exchange['kind']
  sender: string
  session: string
  recipient: string
  targetSession: string | null
  text: string
  timestampMs: number
}

export class Exchanges {
  private database?: Database
  constructor(private dir: string) {}
  private get db() {
    if (!this.database) {
      const db = new Database(this.dir + '/exchanges.sqlite')
      chmodSync(this.dir + '/exchanges.sqlite', 0o600)
      db.run(`CREATE TABLE IF NOT EXISTS deliveries (
        id TEXT, kind TEXT, sender TEXT, session TEXT, recipient TEXT, targetSession TEXT, text TEXT, timestampMs INTEGER,
        PRIMARY KEY(id,kind))`)
      db.run('CREATE INDEX IF NOT EXISTS outbox ON deliveries(sender,session)')
      this.database = db
    }
    return this.database
  }

  request(id: string) {
    return this.db
      .query<Delivery, [string]>(
        "SELECT * FROM deliveries WHERE id=? AND kind='request' AND timestampMs IS NOT NULL",
      )
      .get(id)
  }

  answered(id: string) {
    return !!this.db.query("SELECT 1 FROM deliveries WHERE id=? AND kind='response'").get(id)
  }

  respondedSince(sender: string, sinceMs: number) {
    return !!this.db
      .query("SELECT 1 FROM deliveries WHERE sender=? AND kind='response' AND timestampMs>=?")
      .get(sender, sinceMs)
  }

  requestedSince(sender: string, recipient: string, sinceMs: number) {
    return !!this.db
      .query(
        "SELECT 1 FROM deliveries WHERE sender=? AND recipient=? AND kind='request' AND timestampMs>=?",
      )
      .get(sender, recipient, sinceMs)
  }

  private hasUnansweredRequest(condition: string, ...values: (string | number)[]) {
    return !!this.db
      .query(
        `SELECT 1 FROM deliveries AS request WHERE kind='request' AND ${condition} AND NOT EXISTS (
          SELECT 1 FROM deliveries WHERE id=request.id AND kind='response' AND timestampMs IS NOT NULL)`,
      )
      .get(...values)
  }

  awaitsResponseSince(sender: string, sinceMs: number) {
    return this.hasUnansweredRequest('sender=? AND timestampMs>=?', sender, sinceMs)
  }

  leftUnanswered(recipient: string, sinceMs: number, untilMs: number) {
    return this.hasUnansweredRequest(
      'recipient=? AND timestampMs>=? AND timestampMs<=?',
      recipient,
      sinceMs,
      untilMs,
    )
  }

  reserve(item: Omit<Delivery, 'timestampMs'>) {
    this.db.run('INSERT INTO deliveries VALUES (?,?,?,?,?,?,?,?)', [
      item.id,
      item.kind,
      item.sender,
      item.session,
      item.recipient,
      item.targetSession,
      item.text,
      null,
    ])
  }

  complete(id: string, kind: Exchange['kind'], timestampMs: number | null) {
    if (timestampMs === null)
      this.db.run('DELETE FROM deliveries WHERE id=? AND kind=? AND timestampMs IS NULL', [
        id,
        kind,
      ])
    else
      this.db.run('UPDATE deliveries SET timestampMs=? WHERE id=? AND kind=?', [
        timestampMs,
        id,
        kind,
      ])
  }

  history(agent: string, session: string, messages: Message[], queued: Message[]) {
    const available = existsSync(this.dir + '/exchanges.sqlite')
    const received = new Map<string, { exchange: Exchange; index: number }>()
    const incoming = (message: Message, index: number): Message[] => {
      if (message.role !== 'user' || !message.text.includes('[hwcx agent ')) return [message]
      if (!available) return [message]
      const parts: Message[] = []
      const text = message.text.replaceAll('\r\n', '\n')
      let offset = 0
      const addText = (end: number) => {
        const body = text.slice(offset, end).replace(/^\n|\n$/g, '')
        if (body.trim()) parts.push({ ...message, id: `${message.id}-${offset}`, text: body })
      }
      for (const match of text.matchAll(
        /^\[hwcx agent (hwcx_[a-f0-9]{6}) (request|response|notify) ([a-f0-9-]{36})\]\n/gm,
      )) {
        const [, sender, kind, id] = match
        if (match.index < offset || received.has(id)) continue
        const record = this.db
          .query<Delivery, [string, string]>(
            'SELECT * FROM deliveries WHERE id=? AND kind=? AND timestampMs IS NOT NULL',
          )
          .get(id, kind)
        if (
          !record ||
          publicAgentId(record.sender) !== sender ||
          record.recipient !== agent ||
          (record.targetSession && record.targetSession !== session)
        )
          continue
        const start = match.index + match[0].length
        const body = record.text.replaceAll('\r\n', '\n').trimEnd()
        const end = start + body.length
        if (!text.startsWith(body, start) || !/^\s*(?:\n|$)/.test(text.slice(end))) continue
        addText(match.index)
        const exchange: Exchange = {
          peer: record.sender,
          direction: 'from',
          kind: record.kind,
          id,
        }
        received.set(id, { exchange, index: index + parts.length })
        parts.push({
          id: `from-${record.kind}-${id}`,
          role: 'user',
          timestampMs: message.timestampMs,
          text: record.text,
          exchange,
          ...(message.sentMidTurn ? { sentMidTurn: true } : {}),
        })
        offset = end
      }
      if (!offset) return [message]
      addText(text.length)
      return parts.map((part, position) => (position ? { ...part, continuesMessage: true } : part))
    }
    const items: Message[] = []
    for (const message of messages) items.push(...incoming(message, items.length))
    const waiting = queued.flatMap((m) => incoming(m, items.length))
    const sent = available
      ? this.db
          .query<Delivery, [string, string]>(
            'SELECT * FROM deliveries WHERE sender=? AND session=? AND timestampMs IS NOT NULL ORDER BY timestampMs,rowid',
          )
          .all(agent, session)
      : []
    const combined: Message[] = []
    let index = 0
    for (const { id, kind, recipient, text, timestampMs } of sent) {
      const exchange: Exchange = { id, kind, peer: recipient, direction: 'to' }
      const partner = received.get(id)
      let limit = items.length
      if (
        partner &&
        partner.exchange.peer === recipient &&
        kind !== 'notify' &&
        partner.exchange.kind === (kind === 'request' ? 'response' : 'request')
      ) {
        exchange.paired = true
        partner.exchange.paired = true
        if (kind === 'request') limit = partner.index
        else while (index <= partner.index && index < items.length) combined.push(items[index++])
      }
      while (index < limit && (items[index].timestampMs ?? 0) <= timestampMs)
        combined.push(items[index++])
      combined.push({ id: `to-${kind}-${id}`, role: 'exchange', text, timestampMs, exchange })
    }
    return {
      messages: combined.concat(items.slice(index)),
      ...(waiting.length ? { queued: waiting } : {}),
    }
  }
}
