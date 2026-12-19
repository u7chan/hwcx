import { defaultBranchName } from '../../shared/project'
import { gitSync } from './repositories'
import { registeredProject } from './registry'
import type { BranchSync, Worktree } from '../../shared/project'

const autoFetchIntervalMs = 5 * 60_000
const maxConcurrentFetches = 4
const fetchFailure = 'Fetch できませんでした。接続とアクセス権を確認してください'
const lastFetches = new Map<string, { at: number; succeeded: boolean }>()
const running = new Set<string>()
const waitingForFetchSlot: (() => void)[] = []
let activeFetches = 0

async function fetchInTurn(root: string) {
  while (activeFetches >= maxConcurrentFetches)
    await new Promise<void>((resolve) => waitingForFetchSlot.push(resolve))
  activeFetches++
  try {
    const succeeded = await runGit(root, 'fetch', '--all')
    lastFetches.set(root, { at: Date.now(), succeeded })
    return succeeded
  } finally {
    activeFetches--
    waitingForFetchSlot.shift()?.()
  }
}

async function runGit(path: string, ...args: string[]) {
  const proc = Bun.spawn(['git', '-c', 'core.hooksPath=/dev/null', ...args], {
    cwd: path,
    stdin: 'ignore',
    stdout: 'ignore',
    stderr: 'ignore',
    timeout: 60000,
    env: {
      ...process.env,
      GIT_ALLOW_PROTOCOL: 'https:ssh:file',
      GIT_TERMINAL_PROMPT: '0',
      GIT_SSH_COMMAND: 'ssh -o BatchMode=yes -o ConnectTimeout=10',
    },
  })
  return (await proc.exited) === 0
}

function branchStatus(path: string, trees: Worktree[], defaultBranch: string) {
  const refs = Bun.spawnSync(
    [
      'git',
      'for-each-ref',
      '--format=%(refname:lstrip=2) %(upstream:short) %(upstream:track)',
      'refs/heads/' + defaultBranch,
      ...trees.map((tree) => 'refs/heads/' + tree.branch),
    ],
    {
      cwd: path,
      env: { ...process.env, LC_ALL: 'C' },
      stderr: 'ignore',
    },
  )
  if (!refs.success) throw new Error()
  const branches = new Map<string, BranchSync>()
  for (const line of refs.stdout.toString().split('\n')) {
    const [branch, upstream, ...parts] = line.split(' ')
    if (!branch || !upstream) continue
    const track = parts.join(' ')
    branches.set(branch, {
      upstream,
      gone: track === '[gone]',
      ahead: Number(track.match(/ahead (\d+)/)?.[1] ?? 0),
      behind: Number(track.match(/behind (\d+)/)?.[1] ?? 0),
    })
  }
  return {
    defaultSync: branches.get(defaultBranch) ?? null,
    branches: trees.map((tree) => ({
      id: tree.id,
      branch: tree.branch,
      sync: branches.get(tree.branch) ?? null,
    })),
  }
}

export async function syncProject(
  dir: string,
  id: string,
  action: string,
  worktreeId?: string,
  branch?: string,
) {
  const project = registeredProject(dir, id)
  const root = project?.worktrees[0]?.path
  if (!project || !root) return { error: 'リポジトリが見つかりません' }
  const defaultBranch = defaultBranchName(project)!
  const runningElsewhere = running.has(root)
  if (runningElsewhere && action !== 'auto') return { error: 'Git 操作中です' }
  running.add(root)
  try {
    const remotes = gitSync(root, 'remote')
    if (!remotes.success) throw new Error()
    if (!remotes.stdout.length)
      return {
        hasRemote: false,
        defaultBranch,
        defaultSync: null,
        branches: project.worktrees.map(({ id, branch }) => ({ id, branch, sync: null })),
      }
    if (action === 'pull') {
      const tree = project.worktrees.find((item) => item.id === worktreeId)
      if (!tree?.available || tree.branch !== branch || branch === 'detached HEAD')
        return { error: '作業先が変わりました。再読み込みしてください' }
      if (!(await runGit(tree.path, 'pull', '--ff-only', '--no-rebase')))
        return {
          error: 'Pull できませんでした。ブランチの分岐、作業中の変更、接続を確認してください',
        }
    } else if (!runningElsewhere) {
      const last = lastFetches.get(root)
      const fresh = !!last && Date.now() - last.at < autoFetchIntervalMs
      if (action === 'fetch' || !fresh) {
        if (!(await fetchInTurn(root))) return { error: fetchFailure }
      } else if (!last.succeeded) return { error: fetchFailure }
    }
    return {
      hasRemote: true,
      defaultBranch,
      ...branchStatus(root, project.worktrees, defaultBranch),
    }
  } catch {
    return { error: 'Git の状態を取得できませんでした' }
  } finally {
    if (!runningElsewhere) running.delete(root)
  }
}
