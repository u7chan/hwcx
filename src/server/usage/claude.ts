import type { UsageWindow, UsageWindows } from '../../shared/usage'
import { runCli } from './cli'

const minuteMs = 60_000
const longestWindowMs = 8 * 24 * 60 * minuteMs

function resetTime(text: string | undefined, now: number) {
  const match = text?.match(
    /^([A-Z][a-z]{2} \d{1,2})(?:, \d{4})?(?:,| at) (\d{1,2})(?::(\d{2}))?(am|pm)$/,
  )
  if (!match) return null
  const [, date, hour, minute = '00', period] = match
  const year = new Date(now).getUTCFullYear()
  const candidates = [year, year + 1].map((y) =>
    Date.parse(`${date}, ${y} ${hour}:${minute} ${period!.toUpperCase()} UTC`),
  )
  return candidates.find((at) => at >= now - minuteMs && at <= now + longestWindowMs) ?? null
}

function readWindow(lines: string[], title: string, now: number): UsageWindow {
  const line = lines.find((item) => item.startsWith(title + ':'))
  const percent = line?.slice(title.length + 1).match(/^ (\d+(?:\.\d+)?)% used\b/)?.[1]
  if (!line || !percent) throw new Error('Claude usage is unreadable')
  return {
    percent: Number(percent),
    resetsAt: resetTime(line.match(/\bresets (.+) \(UTC\)$/)?.[1], now),
  }
}

export function parseClaudeUsage(output: string, now: number): UsageWindows {
  const lines = (JSON.parse(output).result as string).split('\n').map((line) => line.trim())
  return {
    fiveHour: readWindow(lines, 'Current session', now),
    week: readWindow(lines, 'Current week (all models)', now),
  }
}

export async function readClaudeUsage(run = runCli, now = Date.now()) {
  const auth = JSON.parse((await run('claude', 'auth', 'status', '--json')).stdout)
  if (!auth.loggedIn || auth.authMethod !== 'claude.ai') return null
  const usage = await run(
    'claude',
    '--safe-mode',
    '-p',
    '/usage',
    '--output-format',
    'json',
    '--no-session-persistence',
  )
  if (usage.exitCode) throw new Error('Claude usage failed')
  return parseClaudeUsage(usage.stdout, now)
}
