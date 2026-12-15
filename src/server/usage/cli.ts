import { execFile } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'

type Result = { exitCode: number; stdout: string; stderr: string }
export type RunCli = (command: string, ...args: string[]) => Promise<Result>

function usageEnv() {
  return {
    PATH: process.env.PATH,
    HOME: homedir(),
    TZ: 'UTC',
    AGY_CLI_DISABLE_AUTO_UPDATE: '1',
    ...(process.env.CLAUDE_CONFIG_DIR && { CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR }),
  }
}

export const runCli: RunCli = async (command, ...args) => {
  const emptyDir = await mkdtemp(tmpdir() + '/hwcx-usage-')
  try {
    return await new Promise<Result>((resolve, reject) => {
      const child = execFile(
        command,
        args,
        { cwd: emptyDir, env: usageEnv(), timeout: 20000, killSignal: 'SIGKILL' },
        (error, stdout, stderr) => {
          if (error && typeof error.code !== 'number') return reject(error)
          resolve({ exitCode: Number(error?.code ?? 0), stdout, stderr })
        },
      )
      child.stdin?.end()
    })
  } finally {
    await rm(emptyDir, { recursive: true, force: true })
  }
}
