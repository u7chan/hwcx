import type { UsageWindow, UsageWindows } from '../../shared/usage'
import { runCli } from './cli'

type Bucket = { id: string; remaining_fraction?: number; reset_time?: string | null }

const signInMessage = 'Please sign in to view available models.'

function readBucket(bucket?: Bucket): UsageWindow {
  if (!bucket) return 'unlimited'
  if (typeof bucket.remaining_fraction !== 'number') throw new Error('agy usage is unreadable')
  return {
    percent: (1 - bucket.remaining_fraction) * 100,
    resetsAt: Date.parse(bucket.reset_time ?? '') || null,
  }
}

function readWindows(buckets: Bucket[], group: string) {
  const fiveHour = buckets.find((bucket) => bucket.id === group + '-5h')
  const week = buckets.find((bucket) => bucket.id === group + '-weekly')
  if (!fiveHour && !week) throw new Error(`agy usage has no ${group} window`)
  return { fiveHour: readBucket(fiveHour), week: readBucket(week) }
}

function readClaudeWindows(buckets: Bucket[]) {
  try {
    return { claudeInAgy: readWindows(buckets, '3p') }
  } catch {
    return {}
  }
}

export function parseAgyUsage(output: string): UsageWindows {
  const groups: { buckets: Bucket[] }[] = JSON.parse(output).command.data.groups
  const buckets = groups.flatMap((group) => group.buckets)
  return { ...readWindows(buckets, 'gemini'), ...readClaudeWindows(buckets) }
}

export async function readAgyUsage(run = runCli) {
  const models = await run('agy', 'models')
  if (models.exitCode) {
    if (models.stderr.includes(signInMessage)) return null
    throw new Error('agy models failed')
  }
  const usage = await run('agy', '-p', '/usage', '--output-format', 'json')
  if (usage.exitCode) throw new Error('agy usage failed')
  return parseAgyUsage(usage.stdout)
}
