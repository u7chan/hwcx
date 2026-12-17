const git = Bun.spawnSync(['git', 'rev-parse', '--short', 'HEAD'], {
  cwd: import.meta.dir,
  stderr: 'ignore',
})

export const startedRevision = git.stdout.toString().trim() || 'unknown'
