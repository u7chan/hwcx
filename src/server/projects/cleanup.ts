import { basename } from 'node:path'
import {
  defaultBranchName,
  detachedHead,
  isRemovableCleanupWorktree,
  type AgentWorktreeBranch,
  type CleanupBranch,
  type CleanupFailure,
  type CleanupResult,
  type CleanupWorktree,
  type ProjectCleanupInfo,
} from '../../shared/project'
import { agentCheckout, projectList, savedAgents } from './agents'
import { projectCheckout, type ProjectCheckout } from './registry'
import {
  detailedWorktrees,
  gitSync,
  isClean,
  removeWorktree,
  type DetailedWorktree,
} from './repositories'

const maxConcurrentStatusChecks = 6

function resolvedDefaultBranch(project: ProjectCheckout) {
  const name = defaultBranchName(project)
  return name && name !== detachedHead ? name : undefined
}

function checkedOutBranches(trees: DetailedWorktree[]) {
  return new Set(trees.filter((tree) => tree.branch !== detachedHead).map((tree) => tree.branch))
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

function mergedBranchNames(root: string, targets: string[], branches: { name: string }[]) {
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
  for (const { name } of branches) {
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
    '--format=%(refname:lstrip=2)%00%(committerdate:unix)%00%(objectname)',
    'refs/heads',
  )
  if (!git.success) return []
  return git.stdout
    .toString()
    .split('\n')
    .flatMap((line) => {
      if (!line) return []
      const [name, seconds, head] = line.split('\0')
      if (!name || !head) return []
      const unix = Number(seconds)
      return [
        { name, head, updatedAt: Number.isFinite(unix) && unix > 0 ? unix * 1000 : undefined },
      ]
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

function worktreesInUse(dir: string, projectId: string) {
  return new Set(
    savedAgents(dir)
      .filter((agent) => agent.projectId === projectId)
      .map((agent) => agent.worktreeId),
  )
}

async function dirtyPaths(trees: DetailedWorktree[]) {
  const dirty = new Set<string>()
  const waiting = trees
    .filter((tree) => tree.id !== 'main' && tree.available && !tree.locked)
    .map((tree) => tree.path)
  async function work() {
    for (let path = waiting.shift(); path; path = waiting.shift()) {
      if (!(await isClean(path))) dirty.add(path)
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(maxConcurrentStatusChecks, waiting.length) }, work),
  )
  return dirty
}

function deleteLocalBranch(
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
  const project = projectCheckout(dir, projectId)
  const mainTree = project?.worktrees[0]
  if (!project || !mainTree?.available) return
  const root = mainTree.path
  const defaultBranch = resolvedDefaultBranch(project)
  const trees = project.worktrees
  const targets = mergeTargets(root, project.worktreeBase, defaultBranch)
  const rawBranches = localBranches(root)
  const mergedSet = mergedBranchNames(root, targets, rawBranches)
  const branchTimestamps = new Map(rawBranches.map((item) => [item.name, item.updatedAt]))
  const headTimestamps = commitTimestamps(
    root,
    trees.flatMap((tree) => (tree.head && !branchTimestamps.has(tree.branch) ? [tree.head] : [])),
  )
  const usedWorktreeIds = worktreesInUse(dir, projectId)
  const dirty = await dirtyPaths(trees.filter((tree) => !usedWorktreeIds.has(tree.id)))
  const checkedOut = checkedOutBranches(trees)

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
        checkedOut: checkedOut.has(item.name),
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
  let project = projectCheckout(dir, projectId)
  if (!project?.worktrees[0]?.available) return
  const root = project.worktrees[0].path
  const paths = new Set(input.worktrees)
  const selected = project.worktrees.filter((tree) => paths.has(tree.path))
  const names = new Set(input.branches)
  const selectedBranches = () =>
    names.size ? localBranches(root).filter(({ name }) => names.has(name)) : []
  let initialHeads: Map<string, string> | undefined
  let dirty = new Set<string>()
  if (selected.length) {
    initialHeads = new Map(selectedBranches().map(({ name, head }) => [name, head]))
    dirty = await dirtyPaths(selected)
    project = projectCheckout(dir, projectId)
    if (!project?.worktrees[0]?.available || project.worktrees[0].path !== root) return
  }
  const defaultBranch = resolvedDefaultBranch(project)
  const deletedWorktrees: string[] = []
  const deletedBranches: string[] = []
  const failures: CleanupFailure[] = []
  const forceSet = new Set(input.forceBranches)

  const selectedTrees = new Map(selected.map((tree) => [tree.path, tree]))
  const currentTrees = new Map(project.worktrees.map((tree) => [tree.path, tree]))
  const usedWorktreeIds = worktreesInUse(dir, projectId)
  const changedBranches = new Set<string>()
  for (const path of paths) {
    const tree = selectedTrees.get(path)
    const label = tree && tree.branch !== detachedHead ? tree.branch : basename(path)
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
    if (!Bun.deepEquals(tree, currentTrees.get(path))) {
      changedBranches.add(tree.branch)
      fail('ワークツリーの状態が変わりました。画面を開き直してからお試しください')
      continue
    }
    if (tree.locked) {
      fail('ロックされているため削除できません')
      continue
    }
    if (dirty.has(path)) {
      fail('未コミットの変更や未追跡ファイルがあります')
      continue
    }
    if (usedWorktreeIds.has(tree.id)) {
      fail('エージェントが使用中です')
      continue
    }
    if (removeWorktree(root, tree.path)) deletedWorktrees.push(tree.path)
    else fail('ワークツリーを削除できませんでした')
  }

  const branches = selectedBranches()
  const currentHeads = new Map(branches.map(({ name, head }) => [name, head]))
  const checkedOut = checkedOutBranches(branches.length ? detailedWorktrees(root) : [])
  const targets = branches.length ? mergeTargets(root, project.worktreeBase, defaultBranch) : []
  const mergedSet = mergedBranchNames(root, targets, branches)

  for (const name of names) {
    const fail = (reason: string) =>
      failures.push({ kind: 'branch', target: name, label: name, reason })
    if (!currentHeads.has(name)) {
      fail('ブランチが見つかりません')
      continue
    }
    if (name === defaultBranch) {
      fail('デフォルトブランチは削除できません')
      continue
    }
    if (
      changedBranches.has(name) ||
      (initialHeads && initialHeads.get(name) !== currentHeads.get(name))
    ) {
      fail('ブランチの状態が変わりました。画面を開き直してからお試しください')
      continue
    }
    if (checkedOut.has(name)) {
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

function deletableWorktreeBranch(
  project: ProjectCheckout,
  tree: DetailedWorktree,
  defaultBranch?: string,
) {
  if (tree.branch === detachedHead || tree.branch === defaultBranch) return
  if (project.worktrees.some((item) => item.id !== tree.id && item.branch === tree.branch)) return
  const root = project.worktrees[0].path
  if (gitSync(root, 'show-ref', '--verify', '--quiet', 'refs/heads/' + tree.branch).success)
    return tree.branch
}

export function agentWorktreeBranch(dir: string, agentId: string): AgentWorktreeBranch | undefined {
  const checkout = agentCheckout(dir, agentId)
  if (!checkout) return
  const { project, linked } = checkout
  const defaultBranch = resolvedDefaultBranch(project)
  const branch = linked && deletableWorktreeBranch(project, linked, defaultBranch)
  if (!branch) return { branch: null, merged: false, noCommits: false }
  const root = project.worktrees[0].path
  const targets = mergeTargets(root, project.worktreeBase, defaultBranch)
  const merged = isBranchMerged(root, branch, targets)
  return { branch, merged, noCommits: merged && hasNoCommitsSinceCreated(root, branch) }
}

export function prepareWorktreeRemoval(
  dir: string,
  agentId: string,
  worktreePath: string,
  branch?: string,
  force = false,
): { root: string; linked: DetailedWorktree; removeBranch?: () => boolean } | { error: string } {
  const checkout = agentCheckout(dir, agentId)
  if (checkout && !checkout.linked && worktreePath !== checkout.project.worktrees[0]?.path)
    return {
      error:
        'ワークツリーが見つかりません。「エージェント」→「終了」でエージェントを一覧から消せます',
    }
  if (checkout?.linked?.path !== worktreePath) return { error: 'メインの作業先は削除できません' }
  const { project, linked } = checkout
  const root = project.worktrees[0].path
  if (branch === undefined) return { root, linked }
  const defaultBranch = resolvedDefaultBranch(project)
  if (deletableWorktreeBranch(project, linked, defaultBranch) !== branch)
    return { error: 'ブランチの状態が変わりました。画面を開き直してからお試しください' }
  const targets = mergeTargets(root, project.worktreeBase, defaultBranch)
  if (!force && !isBranchMerged(root, branch, targets))
    return { error: '未マージのブランチは削除できません' }
  return { root, linked, removeBranch: () => deleteLocalBranch(root, branch, { force, targets }) }
}
