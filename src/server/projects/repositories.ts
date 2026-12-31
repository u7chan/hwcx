import { lstatSync, realpathSync, statSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { remoteName } from '../../shared/remote'
import { detachedHead, type UncommittedChanges, type Worktree } from '../../shared/project'

export type DetailedWorktree = Worktree & {
  available: boolean
  head?: string
  locked: boolean
}

export function gitSync(path: string, ...args: string[]) {
  return Bun.spawnSync(['git', '-C', path, ...args], { stderr: 'ignore' })
}

export function originUrl(path: string) {
  const git = gitSync(path, 'config', '--local', '--get', 'remote.origin.url')
  const url = git.stdout.toString().trim()
  if (git.success && remoteName(url)) return url
}

export function detailedWorktrees(path: string): DetailedWorktree[] {
  const git = gitSync(path, 'worktree', 'list', '--porcelain', '-z')
  if (!git.success) return []
  const records = git.stdout.toString().split('\0\0')
  return records.flatMap((record, index) => {
    const [location, ...fields] = record.split('\0')
    if (!location?.startsWith('worktree ') || fields.includes('bare')) return []
    const worktreePath = location.slice('worktree '.length)
    const branch = fields.find((field) => field.startsWith('branch refs/heads/'))
    const head = fields.find((field) => field.startsWith('HEAD '))?.slice('HEAD '.length)
    return [
      {
        id: index === 0 ? 'main' : worktreePath,
        path: worktreePath,
        branch: branch?.slice('branch refs/heads/'.length) ?? detachedHead,
        head,
        locked: fields.includes('locked') || fields.some((field) => field.startsWith('locked ')),
        available:
          !fields.includes('prunable') &&
          !fields.some((field) => field.startsWith('prunable ')) &&
          !!statSync(worktreePath, { throwIfNoEntry: false })?.isDirectory(),
      },
    ]
  })
}

export function worktreeSummary({ id, path, branch, available }: DetailedWorktree): Worktree {
  return { id, path, branch, available }
}

export function worktrees(path: string) {
  return detailedWorktrees(path).map(worktreeSummary)
}

export function repositoryRoot(input: string) {
  if (!isAbsolute(input) || input.includes('\0')) return
  try {
    const path = realpathSync(input)
    const trees = worktrees(path)
    if (trees[0]?.id === 'main' && trees.some((tree) => tree.path === path && tree.available))
      return trees[0].path
  } catch {
    return
  }
}

export function worktreeBase(path: string) {
  const refs = gitSync(
    path,
    'for-each-ref',
    '--format=%(refname) %(symref)',
    'refs/remotes/origin/HEAD',
    'refs/heads/main',
    'refs/heads/master',
  )
    .stdout.toString()
    .split('\n')
  const remote = refs.find((line) =>
    line.startsWith('refs/remotes/origin/HEAD refs/remotes/origin/'),
  )
  if (remote) return remote.split(' ')[1]!.slice('refs/remotes/'.length)
  for (const name of ['main', 'master']) if (refs.includes('refs/heads/' + name + ' ')) return name
  if (gitSync(path, 'rev-parse', '--verify', '--quiet', 'HEAD').success) return 'HEAD'
}

async function gitStatus(path: string, ...args: string[]) {
  const status = Bun.spawn(
    [
      'git',
      '--no-optional-locks',
      '-C',
      path,
      'status',
      '--porcelain',
      '--ignore-submodules=none',
      ...args,
    ],
    { stdin: 'ignore', stdout: 'pipe', stderr: 'ignore' },
  )
  const [output, exitCode] = await Promise.all([new Response(status.stdout).text(), status.exited])
  if (exitCode === 0) return output
}

export async function isClean(path: string) {
  return (await gitStatus(path, '--untracked-files=normal')) === ''
}

async function indexEntries(path: string) {
  const list = Bun.spawn(['git', '-C', path, 'ls-files', '--stage', '-z'], {
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'ignore',
  })
  const [output, exitCode] = await Promise.all([new Response(list.stdout).text(), list.exited])
  if (exitCode === 0) return output
}

function fileStats(path: string) {
  try {
    return lstatSync(path, { throwIfNoEntry: false })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOTDIR') throw error
  }
}

function hasInitializedSubmodule(path: string, index: string) {
  return index
    .split('\0')
    .filter((entry) => entry.startsWith('160000 '))
    .some((entry) => fileStats(`${path}/${entry.slice(entry.indexOf('\t') + 1)}/.git`))
}

const maxListedChanges = 100

export async function uncommittedChanges(path: string): Promise<UncommittedChanges | undefined> {
  const [status, index] = await Promise.all([
    gitStatus(path, '--untracked-files=all', '--no-renames', '-z'),
    indexEntries(path),
  ])
  if (status === undefined || index === undefined) return
  const changes = status
    .split('\0')
    .filter(Boolean)
    .map((entry) => ({ entry, file: entry.slice('XY '.length) }))
  const hash = new Bun.CryptoHasher('sha256').update(index)
  try {
    for (const { entry, file } of changes) {
      const stats = fileStats(path + '/' + file)
      hash.update(JSON.stringify([entry, stats?.size, stats?.ctimeMs]))
    }
    const hasUntrackedRepository = changes.some(({ file }) => file.endsWith('/'))
    return {
      count: changes.length,
      paths: changes.slice(0, maxListedChanges).map(({ file }) => file),
      fingerprint: hash.digest('hex'),
      containsRepository: hasUntrackedRepository || hasInitializedSubmodule(path, index),
    }
  } catch (error) {
    console.error('uncommitted changes', error)
  }
}

export async function runNetworkGit(
  cwd: string,
  args: string[],
  { protocols, timeoutMs }: { protocols: string; timeoutMs: number },
) {
  const git = Bun.spawn(['git', ...args], {
    cwd,
    stdin: 'ignore',
    stdout: 'ignore',
    stderr: 'ignore',
    timeout: timeoutMs,
    env: {
      ...process.env,
      GIT_ALLOW_PROTOCOL: protocols,
      GIT_TERMINAL_PROMPT: '0',
      GIT_SSH_COMMAND: 'ssh -o BatchMode=yes -o ConnectTimeout=10',
    },
  })
  return (await git.exited) === 0
}

export function removeWorktree(root: string, path: string, { force = false } = {}) {
  return gitSync(root, 'worktree', 'remove', ...(force ? ['--force'] : []), '--', path).success
}

export function isWorktreeUnregistered(root: string, path: string) {
  const trees = detailedWorktrees(root)
  return trees.length > 0 && !trees.some((tree) => tree.path === path)
}

export async function createWorktree(path: string, base: string) {
  const name = 'hwcx-' + crypto.randomUUID().slice(0, 8)
  const target = path + '-' + name
  const ref =
    base === 'HEAD'
      ? base
      : base.startsWith('origin/')
        ? 'refs/remotes/' + base
        : 'refs/heads/' + base
  const git = Bun.spawn(
    [
      'git',
      '-C',
      path,
      '-c',
      'core.hooksPath=/dev/null',
      'worktree',
      'add',
      '--no-track',
      '-b',
      name,
      target,
      ref,
    ],
    {
      stdin: 'ignore',
      stdout: 'ignore',
      stderr: 'ignore',
    },
  )
  if ((await git.exited) === 0) return target
}
