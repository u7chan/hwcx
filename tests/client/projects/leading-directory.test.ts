import { expect, test } from 'bun:test'
import { splitLeadingDirectory } from '../../../src/client/projects/leading-directory'

const workspace = '/home/user/app'

test('a leading cd to the workspace is dropped', () => {
  for (const path of [workspace, workspace + '/', `"${workspace}"`, `'${workspace}'`])
    expect(splitLeadingDirectory(`cd ${path} && git status && ls`, workspace)).toEqual({
      command: 'git status && ls',
    })
})

test('a leading cd to another place is reported as written', () => {
  expect(splitLeadingDirectory('cd packages/web && bun test', workspace)).toEqual({
    command: 'bun test',
    directory: 'packages/web',
  })
  expect(splitLeadingDirectory('cd "/tmp/my app" && ls', workspace)).toEqual({
    command: 'ls',
    directory: '/tmp/my app',
  })
})

test('a command may continue on the line after &&', () => {
  expect(splitLeadingDirectory('cd /tmp &&\nls', workspace)).toEqual({
    command: 'ls',
    directory: '/tmp',
  })
})

test('other forms of cd stay in the command', () => {
  for (const command of [
    'cd /tmp',
    'cd /tmp; ls',
    'cd /tmp || exit',
    'cd - && ls',
    'cd "-" && ls',
    "cd '-L' && ls",
    'cd\nls && pwd',
    'cd /tmp\n&& ls',
    'cd "$HOME/app" && ls',
    'cd $(mktemp -d) && ls',
    'cd /tmp 2>/dev/null && ls',
    'ls && cd /tmp && ls',
    '(cd /tmp && ls)',
  ])
    expect(splitLeadingDirectory(command, workspace)).toEqual({ command })
})
