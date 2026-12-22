import { basename } from 'node:path'
import {
  defaultBranchName,
  isRemovableCleanupWorktree,
  type AgentWorktreeBranch,
  type CleanupBranch,
  type CleanupFailure,
  type CleanupResult,
  type CleanupWorktree,
  type Project,
  type ProjectCleanupInfo,
} from '../../shared/project'
import { projectList, removableWorktreeRoot } from './agents'
import { detailedWorktrees, gitSync, removeWorktree } from './repositories'

const maxConcurrentStatusChecks = 6

function resolvedDefaultBranch(project: Project) {
  const name = defaultBranchName(project)
  return name && name !== 'detached HEAD' ? name : undefined
}

function mergeTargets(root: string, worktreeBase?: string, defaultBranch?: string) {
  const candidates: string[] = []
  if (worktreeBase?.startsWith('origin/')) candidates.push('refs/remotes/' + worktreeBase)
  if (defaultBranch) {
    candidates.push('refs/heads/' + defaultBranch)
    candidates.push('refs/remotes/origin/' + defaultBranch)
  }
  const verified = [...new Set(candidates)].filter(
    (ref) => gitSync(root, 'rev-parse', '--verify', '--quiet', ref).success,
  )
  if (verified.length) return verified
  return gitSync(root, 'rev-parse', '--verify', '--quiet', 'HEAD').success ? ['HEAD'] : []
}

const squashIdentity = {
  GIT_AUTHOR_NAME: 'hwcx',
  GIT_AUTHOR_EMAIL: 'hwcx',
  GIT_AUTHOR_DATE: '2000-01-01T00:00:00Z',
  GIT_COMMITTER_NAME: 'hwcx',
  GIT_COMMITTER_EMAIL: 'hwcx',
  GIT_COMMITTER_DATE: '2000-01-01T00:00:00Z',
}

function squashedCommit(root: string, ref: string, base: string) {
  const git = Bun.spawnSync(
    ['git', '-C', root, 'commit-tree', ref + '^{tree}', '-p', base, '-m', 'squash'],
    { stderr: 'ignore', env: { ...process.env, ...squashIdentity } },
  )
  return git.stdout.toString().trim()
}

function isSquashMerged(root: string, branch: string, targets: string[]) {
  const ref = 'refs/heads/' + branch
  return targets.some((target) => {
    const base = gitSync(root, 'merge-base', target, ref).stdout.toString().trim()
    if (!base || gitSync(root, 'diff', '--quiet', base, ref).success) return false
    const squashed = squashedCommit(root, ref, base)
    return !!squashed && gitSync(root, 'cherry', target, squashed).stdout.toString().startsWith('-')
  })
}

function mergedBranchNames(root: string, targets: string[]) {
  const merged = new Set<string>()
  for (const target of targets) {
    const git = gitSync(
      root,
      'for-each-ref',
      '--format=%(refname:lstrip=2)',
      '--merged=' + target,
      'refs/heads',
    )
    if (!git.success) continue
    for (const line of git.stdout.toString().split('\n')) {
      if (line) merged.add(line)
    }
  }
  for (const { name } of localBranches(root)) {
    if (!merged.has(name) && isSquashMerged(root, name, targets)) merged.add(name)
  }
  return merged
}

function isBranchMerged(root: string, branch: string, targets: string[]) {
  return (
    targets.some(
      (target) =>
        gitSync(root, 'merge-base', '--is-ancestor', 'refs/heads/' + branch, target).success,
    ) || isSquashMerged(root, branch, targets)
  )
}

function hasNoCommitsSinceCreated(root: string, branch: string) {
  const git = gitSync(root, 'log', '-g', '-n1', '--format=%gs', 'refs/heads/' + branch, '--')
  return git.success && git.stdout.toString().startsWith('branch: Created from ')
}

function localBranches(root: string) {
  const git = gitSync(
    root,
    'for-each-ref',
    '--format=%(refname:lstrip=2)%00%(committerdate:unix)',
    'refs/heads',
  )
  if (!git.success) return []
  return git.stdout
    .toString()
    .split('\n')
    .flatMap((line) => {
      if (!line) return []
      const [name, seconds] = line.split('\0')
      if (!name) return []
      const unix = Number(seconds)
      return [{ name, updatedAt: Number.isFinite(unix) && unix > 0 ? unix * 1000 : undefined }]
    })
}

function commitTimestamps(root: string, oids: string[]) {
  const unique = [...new Set(oids.filter((oid) => oid && !/^0+$/.test(oid)))]
  const timestamps = new Map<string, number>()
  if (!unique.length) return timestamps
  const git = gitSync(root, 'show', '-s', '--format=%H%x00%ct', ...unique)
  if (!git.success) return timestamps
  for (const line of git.stdout.toString().split('\n')) {
    if (!line) continue
    const [oid, seconds] = line.split('\0')
    const unix = Number(seconds)
    if (oid && Number.isFinite(unix) && unix > 0) timestamps.set(oid, unix * 1000)
  }
  return timestamps
}

async function isWorktreeClean(path: string) {
  const proc = Bun.spawn(
    [
      'git',
      '--no-optional-locks',
      '-C',
      path,
      'status',
      '--porcelain',
      '--untracked-files=normal',
      '--ignore-submodules=none',
    ],
    {
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'ignore',
    },
  )
  const [stdout, exitCode] = await Promise.all([new Response(proc.stdout).text(), proc.exited])
  return exitCode === 0 && stdout.length === 0
}

async function dirtyPaths(paths: string[]) {
  const dirty = new Set<string>()
  const waiting = [...paths]
  async function work() {
    for (let path = waiting.shift(); path; path = waiting.shift()) {
      if (!(await isWorktreeClean(path))) dirty.add(path)
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(maxConcurrentStatusChecks, waiting.length) }, work),
  )
  return dirty
}

export function deleteLocalBranch(
  root: string,
  branch: string,
  { force, targets }: { force: boolean; targets: string[] },
) {
  if (force) return gitSync(root, 'branch', '-D', '--', branch).success
  if (gitSync(root, 'branch', '-d', '--', branch).success) return true
  if (isBranchMerged(root, branch, targets))
    return gitSync(root, 'branch', '-D', '--', branch).success
  return false
}

function worktreeRank(tree: CleanupWorktree) {
  if (isRemovableCleanupWorktree(tree)) return 0
  if (!tree.isMain && !tree.inUse && !tree.locked && tree.available && tree.dirty) return 1
  if (!tree.isMain && !tree.inUse && tree.locked) return 2
  if (!tree.isMain && tree.inUse) return 3
  return 4
}

function branchRank(branch: CleanupBranch) {
  if (!branch.isDefault && !branch.checkedOut && branch.merged) return 0
  if (!branch.isDefault && !branch.checkedOut) return 1
  if (!branch.isDefault && branch.checkedOut) return 2
  return 3
}

function compareUpdatedAt(a?: number, b?: number) {
  return (a ?? 0) - (b ?? 0)
}

export async function projectCleanupInfo(
  dir: string,
  projectId: string,
): Promise<ProjectCleanupInfo | undefined> {
  const project = projectList(dir).find((item) => item.id === projectId)
  const mainTree = project?.worktrees[0]
  if (!project || !mainTree?.available) return
  const root = mainTree.path
  const defaultBranch = resolvedDefaultBranch(project)
  const trees = detailedWorktrees(root)
  const targets = mergeTargets(root, project.worktreeBase, defaultBranch)
  const mergedSet = mergedBranchNames(root, targets)
  const rawBranches = localBranches(root)
  const branchTimestamps = new Map(rawBranches.map((item) => [item.name, item.updatedAt]))
  const headTimestamps = commitTimestamps(
    root,
    trees.flatMap((tree) => (tree.head && !branchTimestamps.has(tree.branch) ? [tree.head] : [])),
  )
  const usedWorktreeIds = new Set(project.agents.map((agent) => agent.worktreeId))
  const pathsToCheck = trees
    .filter(
      (tree) =>
        tree.id !== 'main' && tree.available && !tree.locked && !usedWorktreeIds.has(tree.id),
    )
    .map((tree) => tree.path)
  const dirty = await dirtyPaths(pathsToCheck)
  const checkedOutBranches = new Set(
    trees.filter((tree) => tree.branch !== 'detached HEAD').map((tree) => tree.branch),
  )

  const worktrees: CleanupWorktree[] = trees
    .map((tree) => ({
      id: tree.id,
      path: tree.path,
      branch: tree.branch,
      updatedAt:
        branchTimestamps.get(tree.branch) ??
        (tree.head ? headTimestamps.get(tree.head) : undefined),
      available: tree.available,
      dirty: dirty.has(tree.path),
      inUse: usedWorktreeIds.has(tree.id),
      locked: tree.locked,
      isMain: tree.id === 'main',
    }))
    .toSorted(
      (a, b) =>
        worktreeRank(a) - worktreeRank(b) ||
        compareUpdatedAt(a.updatedAt, b.updatedAt) ||
        a.branch.localeCompare(b.branch) ||
        a.path.localeCompare(b.path),
    )

  const branches: CleanupBranch[] = rawBranches
    .map((item) => {
      const merged = mergedSet.has(item.name)
      const isDefault = item.name === defaultBranch
      return {
        name: item.name,
        updatedAt: item.updatedAt,
        merged,
        noCommits: merged && !isDefault && hasNoCommitsSinceCreated(root, item.name),
        isDefault,
        checkedOut: checkedOutBranches.has(item.name),
      }
    })
    .toSorted(
      (a, b) =>
        branchRank(a) - branchRank(b) ||
        compareUpdatedAt(a.updatedAt, b.updatedAt) ||
        a.name.localeCompare(b.name),
    )

  return { defaultBranch, worktrees, branches }
}

export async function cleanupProject(
  dir: string,
  projectId: string,
  input: { worktrees: string[]; branches: string[]; forceBranches: string[] },
): Promise<CleanupResult | undefined> {
  const project = projectList(dir).find((item) => item.id === projectId)
  const mainTree = project?.worktrees[0]
  if (!project || !mainTree?.available) return
  const root = mainTree.path
  const defaultBranch = resolvedDefaultBranch(project)
  const usedWorktreeIds = new Set(project.agents.map((agent) => agent.worktreeId))
  const deletedWorktrees: string[] = []
  const deletedBranches: string[] = []
  const failures: CleanupFailure[] = []
  const forceSet = new Set(input.forceBranches)

  const currentTrees = new Map(detailedWorktrees(root).map((tree) => [tree.path, tree]))
  for (const path of new Set(input.worktrees)) {
    const tree = currentTrees.get(path)
    const label = tree && tree.branch !== 'detached HEAD' ? tree.branch : basename(path)
    const fail = (reason: string) =>
      failures.push({ kind: 'worktree', target: path, label, reason })
    if (!tree) {
      fail('ワークツリーが見つかりません')
      continue
    }
    if (tree.id === 'main') {
      fail('メインのワークツリーは削除できません')
      continue
    }
    if (usedWorktreeIds.has(tree.id)) {
      fail('エージェントが使用中です')
      continue
    }
    if (tree.locked) {
      fail('ロックされているため削除できません')
      continue
    }
    if (tree.available && !(await isWorktreeClean(tree.path))) {
      fail('未コミットの変更や未追跡ファイルがあります')
      continue
    }
    if (removeWorktree(root, tree.path)) deletedWorktrees.push(tree.path)
    else fail('ワークツリーを削除できませんでした')
  }

  const remainingTrees = detailedWorktrees(root)
  const checkedOutBranches = new Set(
    remainingTrees.filter((tree) => tree.branch !== 'detached HEAD').map((tree) => tree.branch),
  )
  const existingBranches = new Set(localBranches(root).map((item) => item.name))
  const targets = mergeTargets(root, project.worktreeBase, defaultBranch)
  const mergedSet = mergedBranchNames(root, targets)

  for (const name of new Set(input.branches)) {
    const fail = (reason: string) =>
      failures.push({ kind: 'branch', target: name, label: name, reason })
    if (!existingBranches.has(name)) {
      fail('ブランチが見つかりません')
      continue
    }
    if (name === defaultBranch) {
      fail('デフォルトブランチは削除できません')
      continue
    }
    if (checkedOutBranches.has(name)) {
      fail('ワークツリーで使用中のため削除できません')
      continue
    }
    const merged = mergedSet.has(name)
    const force = forceSet.has(name)
    if (!merged && !force) {
      fail('未マージのため削除できません')
      continue
    }
    if (deleteLocalBranch(root, name, { force, targets })) deletedBranches.push(name)
    else fail('ブランチを削除できませんでした')
  }

  const cleanup = (await projectCleanupInfo(dir, projectId)) ?? {
    defaultBranch,
    worktrees: [],
    branches: [],
  }
  return {
    deletedWorktrees,
    deletedBranches,
    failures,
    cleanup,
    projects: projectList(dir),
  }
}

export function agentWorktreeBranch(dir: string, agentId: string): AgentWorktreeBranch | undefined {
  const project = projectList(dir).find((item) => item.agents.some((agent) => agent.id === agentId))
  const agent = project?.agents.find((item) => item.id === agentId)
  if (!project || !agent) return
  const root = removableWorktreeRoot(dir, agentId, agent.worktreeId)
  if (!root) return { branch: null, merged: false, noCommits: false }
  const trees = detailedWorktrees(root)
  const tree = trees.find((item) => item.id !== 'main' && item.path === agent.worktreeId)
  const defaultBranch = resolvedDefaultBranch(project)
  if (
    !tree ||
    !tree.available ||
    tree.branch === 'detached HEAD' ||
    tree.branch === defaultBranch ||
    trees.filter((item) => item.branch === tree.branch).length > 1
  )
    return { branch: null, merged: false, noCommits: false }
  if (!gitSync(root, 'show-ref', '--verify', '--quiet', 'refs/heads/' + tree.branch).success)
    return { branch: null, merged: false, noCommits: false }
  const targets = mergeTargets(root, project.worktreeBase, defaultBranch)
  const merged = isBranchMerged(root, tree.branch, targets)
  return {
    branch: tree.branch,
    merged,
    noCommits: merged && hasNoCommitsSinceCreated(root, tree.branch),
  }
}

export function prepareAgentBranchDeletion(
  dir: string,
  agentId: string,
  worktreePath: string,
  branch: string,
  force: boolean,
): { root: string; targets: string[] } | { error: string } {
  const project = projectList(dir).find((item) =>
    item.agents.some((agent) => agent.id === agentId && agent.worktreeId === worktreePath),
  )
  const root = removableWorktreeRoot(dir, agentId, worktreePath)
  if (!project || !root) return { error: 'メインの作業先は削除できません' }
  const trees = detailedWorktrees(root)
  const tree = trees.find((item) => item.id !== 'main' && item.path === worktreePath)
  const defaultBranch = resolvedDefaultBranch(project)
  if (
    !tree ||
    !tree.available ||
    tree.branch !== branch ||
    branch === 'detached HEAD' ||
    branch === defaultBranch ||
    trees.filter((item) => item.branch === branch).length > 1 ||
    !gitSync(root, 'show-ref', '--verify', '--quiet', 'refs/heads/' + branch).success
  )
    return { error: 'ブランチの状態が変わりました。画面を開き直してからお試しください' }
  const targets = mergeTargets(root, project.worktreeBase, defaultBranch)
  if (!force && !isBranchMerged(root, branch, targets))
    return { error: '未マージのブランチは削除できません' }
  return { root, targets }
}
