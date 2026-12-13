import { homedir } from 'node:os'
import type { Project } from '../shared/project'

export const sandbox = `${homedir()}/.local/share/orc/sandbox`

export const projects: Project[] = [
  {
    id: 'orc',
    name: 'orc',
    repository: { kind: 'remote', url: 'https://github.com/u7chan/orc.git' },
    worktrees: [
      { id: 'main', path: '/home/u7dev/workspace/orc', branch: 'main' },
      { id: 'dev', path: '/home/u7dev/workspace/orc-dev', branch: 'feat/projects' },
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
    agents: [{ id: 'codex', name: 'Codex', worktreeId: 'main', terminal: true }],
  },
]
