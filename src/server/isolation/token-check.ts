import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'

const checkTimeoutMs = 30_000

export type TokenCheck = 'valid' | 'invalid' | 'unconfirmed'

export function isClaudeToken(value: unknown): value is string {
  return typeof value === 'string' && /^sk-ant-oat\d+-[\w-]{20,}$/.test(value)
}

export async function checkClaudeToken(token: string): Promise<TokenCheck> {
  const configDir = await mkdtemp(tmpdir() + '/hwcx-token-check-')
  try {
    const cli = Bun.spawn(
      [
        'claude',
        '-p',
        'Reply with ok.',
        '--model',
        'haiku',
        '--tools',
        '',
        '--no-session-persistence',
      ],
      {
        cwd: configDir,
        env: { ...process.env, CLAUDE_CONFIG_DIR: configDir, CLAUDE_CODE_OAUTH_TOKEN: token },
        stdin: 'ignore',
        stdout: 'pipe',
        stderr: 'pipe',
        timeout: checkTimeoutMs,
      },
    )
    const [output, errors, exitCode] = await Promise.all([
      new Response(cli.stdout).text(),
      new Response(cli.stderr).text(),
      cli.exited,
    ])
    if (exitCode === 0) return 'valid'
    return /\b401\b|authenticat/i.test(output + errors) ? 'invalid' : 'unconfirmed'
  } finally {
    await rm(configDir, { recursive: true, force: true })
  }
}
