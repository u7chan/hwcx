import { githubRepositoryUrl } from '../../shared/remote'
import { gitSync, originUrl, worktreeBase } from '../projects/repositories'
import type { Message } from './history'

export type PullRequest = {
  number: number
  url: string
  mergedAtMs: number | null
  headCommit: string
}

export function isNewOrUpdated(
  current: PullRequest | null,
  known: Pick<PullRequest, 'number' | 'headCommit'> | null | undefined,
): current is PullRequest {
  return (
    !!current &&
    current.mergedAtMs === null &&
    (current.number !== known?.number || current.headCommit !== known.headCommit)
  )
}

type GitHubPullRequest = {
  number: number
  state: 'OPEN' | 'MERGED' | 'CLOSED'
  mergedAt: string | null
  isCrossRepository: boolean
  headRefOid: string
}

const cacheMs = 60_000
const jsonFields = ['--json', 'number,state,mergedAt,isCrossRepository,headRefOid']

async function runGh(args: string[]): Promise<unknown> {
  const gh = Bun.spawn(['gh', ...args], {
    stdin: 'ignore',
    stderr: 'ignore',
    timeout: 10_000,
    env: { ...process.env, GH_PROMPT_DISABLED: '1' },
  })
  const output = await new Response(gh.stdout).text()
  if ((await gh.exited) !== 0) throw new Error('gh failed')
  return JSON.parse(output)
}

function pushedBranches(cwd: string) {
  const branch = gitSync(cwd, 'symbolic-ref', '--quiet', '--short', 'HEAD').stdout.toString().trim()
  if (!branch) return []
  const upstream = gitSync(cwd, 'config', '--get', `branch.${branch}.merge`)
    .stdout.toString()
    .trim()
    .replace(/^refs\/heads\//, '')
  const defaultBranch = worktreeBase(cwd)?.replace(/^origin\//, '')
  return [...new Set([upstream, branch])].filter((name) => name && name !== defaultBranch)
}

function lastMentionedPullRequest(messages: Message[], repositoryUrl: string) {
  const prefix = repositoryUrl.toLowerCase() + '/pull/'
  for (const { role, text } of messages.toReversed()) {
    if (role !== 'assistant') continue
    const mentioned = Array.from(
      text.matchAll(/https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/([1-9]\d*)/gi),
    ).findLast(([url]) => url.toLowerCase().startsWith(prefix))
    if (mentioned) return Number(mentioned[1])
  }
}

function shown(
  { number, mergedAt, headRefOid }: GitHubPullRequest,
  repositoryUrl: string,
): PullRequest {
  return {
    number,
    url: `${repositoryUrl}/pull/${number}`,
    mergedAtMs: mergedAt ? Date.parse(mergedAt) : null,
    headCommit: headRefOid,
  }
}

export class PullRequests {
  private cache = new Map<string, { expires: number; result: unknown }>()
  private pending = new Map<string, Promise<unknown>>()

  constructor(private run = runGh) {}

  private async query(args: string[], refresh: boolean) {
    const key = args.join('\n')
    if (!refresh) {
      const cached = this.cache.get(key)
      if (cached && cached.expires > Date.now()) return cached.result
      const running = this.pending.get(key)
      if (running) return running
    }
    const request = this.run([...args, ...jsonFields])
    this.pending.set(key, request)
    try {
      const result = await request
      if (this.pending.get(key) === request) {
        const now = Date.now()
        for (const [id, cached] of this.cache) if (cached.expires <= now) this.cache.delete(id)
        this.cache.set(key, { expires: now + cacheMs, result })
      }
      return result
    } finally {
      if (this.pending.get(key) === request) this.pending.delete(key)
    }
  }

  async find(cwd: string, readMessages: () => Promise<Message[]>, refresh: boolean) {
    return (
      (await this.findOnBranch(cwd, refresh)) ??
      (await this.findMentioned(cwd, readMessages, refresh))
    )
  }

  async findOnBranch(cwd: string, refresh: boolean): Promise<PullRequest | null> {
    const repositoryUrl = githubRepositoryUrl(originUrl(cwd) ?? '')
    if (!repositoryUrl) return null
    for (const branch of pushedBranches(cwd)) {
      const list = (await this.query(
        ['pr', 'list', '--repo', repositoryUrl, '--head', branch, '--state', 'all'],
        refresh,
      )) as GitHubPullRequest[]
      const found = list.find((item) => item.state !== 'CLOSED' && !item.isCrossRepository)
      if (found) return shown(found, repositoryUrl)
    }
    return null
  }

  async findMentioned(
    cwd: string,
    readMessages: () => Promise<Message[]>,
    refresh: boolean,
  ): Promise<PullRequest | null> {
    const repositoryUrl = githubRepositoryUrl(originUrl(cwd) ?? '')
    if (!repositoryUrl) return null
    const number = lastMentionedPullRequest(await readMessages(), repositoryUrl)
    if (!number) return null
    const mentioned = (await this.query(
      ['pr', 'view', String(number), '--repo', repositoryUrl],
      refresh,
    )) as GitHubPullRequest
    return mentioned.state === 'CLOSED' ? null : shown(mentioned, repositoryUrl)
  }
}
