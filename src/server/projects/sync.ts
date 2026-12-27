import { defaultBranchName, detachedHead } from '../../shared/project'
import { savedAgents } from './agents'
import { gitSync, isClean, runNetworkGit } from './repositories'
import { projectCheckout, type ProjectCheckout } from './registry'
import type { BranchSync, Worktree } from '../../shared/project'

const autoFetchIntervalMs = 5 * 60_000
const maxConcurrentFetches = 4
const fetchFailure = 'Fetch できませんでした。接続とアクセス権を確認してください'
const lastFetches = new Map<string, { at: number; succeeded: boolean }>()
const running = new Map<string, Promise<void>>()
const waitingForFetchSlot: (() => void)[] = []
let activeFetches = 0

async function fetchInTurn(root: string, ...target: string[]) {
  while (activeFetches >= maxConcurrentFetches)
    await new Promise<void>((resolve) => waitingForFetchSlot.push(resolve))
  activeFetches++
  try {
    return await runGit(root, 'fetch', ...target)
  } finally {
    activeFetches--
    waitingForFetchSlot.shift()?.()
  }
}

async function fetchAll(root: string) {
  const succeeded = await fetchInTurn(root, '--all')
  lastFetches.set(root, { at: Date.now(), succeeded })
  return succeeded
}

export async function fetchOriginBranch(root: string, branch: string) {
  for (let operation = running.get(root); operation; operation = running.get(root)) await operation
  const operation = Promise.withResolvers<void>()
  running.set(root, operation.promise)
  try {
    return await fetchInTurn(root, 'origin', `+refs/heads/${branch}:refs/remotes/origin/${branch}`)
  } finally {
    running.delete(root)
    operation.resolve()
  }
}

function runGit(path: string, ...args: string[]) {
  return runNetworkGit(path, ['-c', 'core.hooksPath=/dev/null', ...args], {
    protocols: 'https:ssh:file',
    timeoutMs: 60_000,
  })
}

function headCommit(path: string) {
  return gitSync(path, 'rev-parse', 'HEAD').stdout.toString().trim()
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
  const defaultSync = branches.get(defaultBranch) ?? null
  const isDefaultUpstream = (upstream: string) =>
    upstream === 'origin/' + defaultBranch || upstream === defaultSync?.upstream
  return {
    defaultSync,
    branches: trees.map((tree) => {
      const sync = branches.get(tree.branch) ?? null
      return {
        id: tree.id,
        branch: tree.branch,
        sync:
          tree.branch !== defaultBranch && sync && isDefaultUpstream(sync.upstream) ? null : sync,
      }
    }),
  }
}

async function hasUncommittedMainChanges(project: ProjectCheckout, defaultBranch: string) {
  const main = project.worktrees[0]!
  return main.branch !== defaultBranch && main.available && !(await isClean(main.path))
}

async function switchRefusal(
  dir: string,
  project: ProjectCheckout,
  defaultBranch: string,
  branch?: string,
) {
  const main = project.worktrees[0]!
  const clean = main.available && (await isClean(main.path))
  if (!main.available || main.branch !== branch || branch === defaultBranch)
    return '作業先が変わりました。再読み込みしてください'
  const agentsOnMain = savedAgents(dir).some(
    (agent) => agent.projectId === project.id && agent.worktreeId === 'main',
  )
  if (agentsOnMain) return 'メインの作業先にエージェントがいるため切り替えられません'
  if (project.worktrees.some((tree) => tree.id !== 'main' && tree.branch === defaultBranch))
    return defaultBranch + ' は別の作業先で開いているため切り替えられません'
  if (!clean) return '未コミットの変更があるため切り替えられません'
}

export async function syncProject(
  dir: string,
  id: string,
  action: string,
  worktreeId?: string,
  branch?: string,
) {
  let project = projectCheckout(dir, id)
  const root = project?.worktrees[0]?.path
  if (!project || !root) return { error: 'リポジトリが見つかりません' }
  let runningElsewhere = running.get(root)
  while (runningElsewhere && action === 'fetchAfterRemoval') {
    await runningElsewhere
    project = projectCheckout(dir, id)
    if (project?.worktrees[0]?.path !== root)
      return { error: '作業先が変わりました。再読み込みしてください' }
    runningElsewhere = running.get(root)
  }
  const defaultBranch = defaultBranchName(project)!
  if (runningElsewhere && action !== 'auto') return { error: 'Git 操作中です' }
  const operation = Promise.withResolvers<void>()
  if (!runningElsewhere) running.set(root, operation.promise)
  try {
    if (action === 'switch') {
      const refusal = await switchRefusal(dir, project, defaultBranch, branch)
      if (refusal) return { error: refusal }
      const switched = await runGit(root, 'switch', defaultBranch)
      project = projectCheckout(dir, id)
      if (!project?.worktrees[0]) return { error: 'リポジトリが見つかりません' }
      if (!switched) return { error: 'ブランチを切り替えられませんでした' }
    }
    const mainDirty = await hasUncommittedMainChanges(project, defaultBranch)
    const remotes = gitSync(root, 'remote')
    if (!remotes.success) throw new Error()
    if (!remotes.stdout.length)
      return {
        hasRemote: false,
        headMoved: false,
        defaultBranch,
        mainDirty,
        defaultSync: null,
        branches: project.worktrees.map(({ id, branch }) => ({ id, branch, sync: null })),
      }
    let headMoved = false
    if (action === 'pull') {
      const tree = project.worktrees.find((item) => item.id === worktreeId)
      if (!tree?.available || tree.branch !== branch || branch === detachedHead)
        return { error: '作業先が変わりました。再読み込みしてください' }
      const headBefore = headCommit(tree.path)
      if (!(await runGit(tree.path, 'pull', '--ff-only', '--no-rebase')))
        return {
          error: 'Pull できませんでした。ブランチの分岐、作業中の変更、接続を確認してください',
        }
      headMoved = headCommit(tree.path) !== headBefore
    } else if (action !== 'switch' && !runningElsewhere) {
      const last = lastFetches.get(root)
      const fresh = !!last && Date.now() - last.at < autoFetchIntervalMs
      if (action === 'fetch' || action === 'fetchAfterRemoval' || !fresh) {
        if (!(await fetchAll(root))) return { error: fetchFailure }
      } else if (!last.succeeded) return { error: fetchFailure }
    }
    return {
      hasRemote: true,
      headMoved,
      defaultBranch,
      mainDirty,
      ...branchStatus(root, project.worktrees, defaultBranch),
    }
  } catch {
    return { error: 'Git の状態を取得できませんでした' }
  } finally {
    if (!runningElsewhere) running.delete(root)
    operation.resolve()
  }
}
