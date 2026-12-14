import { homedir } from 'node:os'
import type { Project } from '../shared/project'

export const sandbox = `${homedir()}/.local/share/hwcx/sandbox`

export const projects: Project[] = [
  {
    id: 'hwcx',
    name: 'hwcx',
    repository: { kind: 'remote', url: 'https://github.com/u7chan/hwcx.git' },
    worktrees: [
      { id: 'main', path: '/home/u7dev/workspace/hwcx', branch: 'main' },
      { id: 'dev', path: '/home/u7dev/workspace/hwcx-dev', branch: 'feat/projects' },
    ],
    agents: [
      { id: 'developer', name: 'Developer', worktreeId: 'dev' },
      { id: 'reviewer', name: 'Reviewer', worktreeId: 'main' },
    ],
  },
  {
    id: 'sandbox',
    name: 'sandbox',
    repository: { kind: 'local', path: sandbox },
    worktrees: [{ id: 'main', path: sandbox, branch: 'main' }],
    agents: [
      { id: 'codex', name: 'Codex', worktreeId: 'main', terminal: true },
      { id: 'claude', name: 'Claude Code', worktreeId: 'main', terminal: true },
      { id: 'agy', name: 'Antigravity', worktreeId: 'main', terminal: 'tui' },
    ],
  },
]
