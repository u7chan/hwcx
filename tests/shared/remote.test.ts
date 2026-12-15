import { expect, test } from 'bun:test'
import { githubRepositoryUrl, remoteName } from '../../src/shared/remote'

test('remote URLs accept HTTPS and SSH and reject credentials, options and traversal', () => {
  for (const url of [
    'https://example.org/team/demo.git',
    'git@example.org:team/demo.git',
    'ssh://git@example.org:2222/team/demo',
  ])
    expect(remoteName(url)).toBe('demo')
  for (const url of [
    'file:///tmp/repo',
    '--upload-pack=x',
    'https://user:pass@example.org/demo',
    'https://host/../repo',
    'git@host:..',
    'https://host/.git',
    'https://host/..git',
    'https://host/a?key=1',
    'ext::cmd',
  ])
    expect(remoteName(url)).toBeUndefined()
})

test('GitHub remotes resolve to their repository page', () => {
  for (const url of [
    'https://github.com/team/demo.git',
    'https://github.com/team/demo',
    'git@github.com:team/demo.git',
    'ssh://git@github.com/team/demo.git',
  ])
    expect(githubRepositoryUrl(url)).toBe('https://github.com/team/demo')
  for (const url of ['https://example.org/team/demo.git', 'git@github.com:demo.git'])
    expect(githubRepositoryUrl(url)).toBeUndefined()
})
