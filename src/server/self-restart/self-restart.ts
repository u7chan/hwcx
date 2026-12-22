import { accessSync, constants, statSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import type { RestartFailure, SelfRestartSettings } from '../../shared/self-restart'
import { registeredProject } from '../projects/registry'
import { readSettings, writeSettings } from '../settings'

const responseFlushMs = 100
const shownErrorLines = 10
const serverOnly = 'サーバー環境でのみ使えます'

function isExecutableFile(path: string) {
  if (!isAbsolute(path) || /\p{Cc}/u.test(path)) return false
  try {
    accessSync(path, constants.X_OK)
    return statSync(path).isFile()
  } catch {
    return false
  }
}

async function run(command: string, cwd: string): Promise<RestartFailure> {
  await Bun.sleep(responseFlushMs)
  try {
    const proc = Bun.spawn([command], { cwd, stdin: 'ignore', stdout: 'inherit', stderr: 'pipe' })
    const [exitCode, stderr] = await Promise.all([proc.exited, new Response(proc.stderr).text()])
    const errorOutput = Bun.stripANSI(stderr).trim()
    console.error(`self-restart: ${command} exited with ${exitCode}\n${errorOutput}`)
    return {
      message:
        exitCode === 0
          ? '再起動コマンドは終了しましたが、HWCX は再起動していません'
          : `再起動コマンドが失敗しました（終了コード ${exitCode}）`,
      errorTail: errorOutput.split('\n').slice(-shownErrorLines).join('\n'),
    }
  } catch (error) {
    console.error('self-restart', error)
    return { message: '再起動コマンドを実行できませんでした', errorTail: '' }
  }
}

export function createSelfRestart(dir: string, onServer: boolean) {
  const path = dir + '/restart.json'
  let running = false
  let lastRun: Promise<RestartFailure> | undefined

  function settings(): SelfRestartSettings {
    return readSettings(path, { command: '', projectId: '', afterPull: false })
  }

  function targetCheckout(projectId: string) {
    return registeredProject(dir, projectId)?.worktrees[0]?.path
  }

  function start() {
    if (!onServer) return serverOnly
    if (running) return
    const { command, projectId } = settings()
    const checkout = targetCheckout(projectId)
    if (!command || !checkout) return '再起動コマンドと対象プロジェクトを設定してください'
    running = true
    lastRun = run(command, checkout).finally(() => {
      running = false
    })
  }

  return {
    settings: () => (onServer ? settings() : null),
    save(next: SelfRestartSettings) {
      if (!onServer) return serverOnly
      if (next.command && !isExecutableFile(next.command))
        return 'サーバー上の実行できるファイルを絶対パスで指定してください'
      if (next.command && !targetCheckout(next.projectId))
        return '対象プロジェクトを選択してください'
      writeSettings(path, next)
    },
    start,
    startAfterPull(projectId: string, worktreeId?: string) {
      const { command, projectId: target, afterPull } = settings()
      if (!command || !afterPull || projectId !== target || worktreeId !== 'main') return false
      return !start()
    },
    async failure() {
      return (await lastRun) ?? null
    },
  }
}

export type SelfRestart = ReturnType<typeof createSelfRestart>
