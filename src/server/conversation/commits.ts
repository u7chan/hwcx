import type { Message } from './history'
import type { FileChange } from './workspace-tree'
import {
  emptyTree,
  gitOutput,
  gitRecords,
  hunksOnly,
  isWithheld,
  plainDiff,
} from './workspace-tree'

export const commitHashPattern = /^[0-9a-f]{7,40}$/
const quotedCommitHash = /`([0-9a-f]{7,40})`/g

export type CommitFile = { path: string; change: FileChange }

export async function mentionedCommits(cwd: string, messages: Pick<Message, 'role' | 'text'>[]) {
  const mentions = messages.map(({ role, text }) =>
    role === 'assistant'
      ? [...new Set(Array.from(text.matchAll(quotedCommitHash), ([, hash]) => hash!))]
      : [],
  )
  const hashes = [...new Set(mentions.flat())]
  if (!hashes.length) return []
  try {
    const git = Bun.spawn(
      ['git', '--no-optional-locks', 'cat-file', '--batch-check=%(objecttype)'],
      {
        cwd,
        stdin: new Blob([hashes.map((hash) => hash + '^{commit}\n').join('')]),
        stderr: 'ignore',
      },
    )
    const types = (await new Response(git.stdout).text()).split('\n')
    if ((await git.exited) !== 0) return []
    const commits = new Set(hashes.filter((_, i) => types[i] === 'commit'))
    return mentions.map((list) => list.filter((hash) => commits.has(hash)))
  } catch {
    return []
  }
}

async function resolvedCommit(cwd: string, hash: string) {
  try {
    const revision = hash + '^{commit}'
    return (await gitOutput(cwd, 'rev-parse', '--verify', '--quiet', revision)).toString().trim()
  } catch {
    return null
  }
}

async function parentOf(cwd: string, commit: string) {
  try {
    return (await gitOutput(cwd, 'rev-parse', '--verify', '--quiet', commit + '^'))
      .toString()
      .trim()
  } catch {
    return emptyTree(cwd)
  }
}

function isVisible(cwd: string, path: string) {
  return !isWithheld(cwd, path)
}

function changeOf(status: string): FileChange {
  if (status === 'A' || status === 'D') return status
  return 'M'
}

export async function commitSummary(cwd: string, hash: string) {
  const commit = await resolvedCommit(cwd, hash)
  if (!commit) return null
  const parent = await parentOf(cwd, commit)
  const [header, records] = await Promise.all([
    gitOutput(cwd, 'show', '-s', '--format=%ct%n%an%n%s', commit, '--'),
    gitRecords(cwd, 'diff', '--name-status', '--no-renames', parent, commit),
  ])
  const files: CommitFile[] = []
  for (let i = 0; i + 1 < records.length; i += 2) {
    const path = records[i + 1]!
    if (isVisible(cwd, path)) files.push({ path, change: changeOf(records[i]!) })
  }
  const [committedAt = '', author = '', subject = ''] = header.toString().trim().split('\n')
  return { hash: commit, committedAtMs: Number(committedAt) * 1000, author, subject, files }
}

export async function commitDiff(cwd: string, hash: string, path: string) {
  const commit = await resolvedCommit(cwd, hash)
  if (!commit || !isVisible(cwd, path)) return null
  const parent = await parentOf(cwd, commit)
  return hunksOnly(
    await gitOutput(cwd, 'diff', ...plainDiff, '--unified=3', parent, commit, '--', path),
  )
}
