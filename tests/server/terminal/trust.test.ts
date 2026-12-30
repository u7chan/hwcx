import { expect, test } from 'bun:test'
import {
  asksRepositoryTrust,
  selectsTrust,
  showsTrustPrompt,
} from '../../../src/server/terminal/trust'

const claudeAsking = (selected: 'no' | 'yes') =>
  [
    '─'.repeat(40),
    ' Trust this folder?',
    '',
    ' /home/user/workspace/repo',
    '',
    ' Files here can run code without asking. Learn more',
    '',
    selected === 'no' ? ' ❯ No, exit' : '   No, exit',
    selected === 'yes' ? ' ❯ Yes, I trust this folder' : '   Yes, I trust this folder',
    '',
    ' enter to confirm · esc to cancel',
    '',
  ].join('\n')

const claudeAskingRepository = (selected: 'no' | 'yes') =>
  claudeAsking(selected)
    .replaceAll('this folder', 'this repository')
    .replace('/workspace/repo', '/workspace/repo\n Opened from /home/user/workspace/repo-worktree')

const codexAsking = [
  '  Folder access',
  '  /home/user/workspace/repo',
  '',
  '  Trust this folder? Codex can read, edit, and run files here, subject to your permission settings.',
  '',
  '› 1. Trust and continue',
  '  2. Back to Agent Command Center',
  '',
  '  enter continue · esc back · ^c quit',
].join('\n')

const codexAskingRepository = codexAsking.replace(
  '/workspace/repo\n',
  '/workspace/repo-worktree\n\n  Note: You’re in a subdirectory of a Git project. Trusting will apply to\n  the repository root:\n  /home/user/workspace/repo\n',
)

const agyAsking = [
  'Accessing workspace:',
  '',
  '/home/user/workspace/repo',
  '',
  'Do you trust the contents of this project?',
  '',
  'Antigravity CLI requires permission to read, edit, and execute files here.',
  '',
  '> Yes, I trust this folder',
  '  No, exit',
  '',
  '  ↑/↓ Navigate · enter Confirm',
  ' '.repeat(60) + 'Gemini Helium · xhigh',
].join('\n')

test('each CLI shows its folder trust prompt with the trusting choice selected or not', () => {
  expect(showsTrustPrompt('claude', claudeAsking('no'))).toBe(true)
  expect(selectsTrust('claude', claudeAsking('no'))).toBe(false)
  expect(selectsTrust('claude', claudeAsking('yes'))).toBe(true)
  expect(showsTrustPrompt('codex', codexAsking)).toBe(true)
  expect(selectsTrust('codex', codexAsking)).toBe(true)
  expect(showsTrustPrompt('agy', agyAsking)).toBe(true)
  expect(selectsTrust('agy', agyAsking)).toBe(true)
})

test('Claude Code asks to trust the whole repository when it starts in a worktree', () => {
  expect(showsTrustPrompt('claude', claudeAskingRepository('no'))).toBe(true)
  expect(selectsTrust('claude', claudeAskingRepository('no'))).toBe(false)
  expect(selectsTrust('claude', claudeAskingRepository('yes'))).toBe(true)
  expect(asksRepositoryTrust('claude', claudeAskingRepository('no'))).toBe(true)
  expect(asksRepositoryTrust('claude', claudeAsking('no'))).toBe(false)
  expect(asksRepositoryTrust('codex', codexAsking)).toBe(false)
  expect(asksRepositoryTrust('agy', agyAsking)).toBe(false)
})

test('Codex names the whole repository as the trust target when it starts in a worktree', () => {
  expect(showsTrustPrompt('codex', codexAskingRepository)).toBe(true)
  expect(selectsTrust('codex', codexAskingRepository)).toBe(true)
  expect(asksRepositoryTrust('codex', codexAskingRepository)).toBe(true)
})

test('a trust prompt left in the history above the screen is not taken as asking', () => {
  const answered = claudeAsking('yes') + '\n' + Array(30).fill('').join('\n') + '\n❯ \n'
  expect(showsTrustPrompt('claude', answered + 'x')).toBe(false)
  expect(showsTrustPrompt('codex', claudeAsking('no'))).toBe(false)
  expect(showsTrustPrompt('agy', claudeAsking('yes'))).toBe(false)
})
