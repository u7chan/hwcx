import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import type { Isolation } from '../../shared/isolation'
import { authDir } from '../auth/credentials'
import type { Target } from '../projects/agents'
import { claudeHome } from '../providers/cli-homes'
import { launchCommand } from '../providers/commands'
import { readSettings, writeSettings } from '../settings'
import { readSystemPromptSettings, systemPromptArgs } from '../system-prompt/system-prompt'
import { prepareImage } from './image'
import { IsolationError } from './isolation-error'
import { isolatedClaudeHome } from './paths'
import { relayDir, startRelay, stopRelay } from './relays'
import { readClaudeToken, readIsolationSettings } from './settings'

const plugin = resolve(import.meta.dir, '../../../claude-mod')
const homeInside = '/home/agent'
const claudeHomeInside = homeInside + '/.claude'
const pluginInside = '/opt/hwcx/claude-mod'
const sharedSettings = ['model', 'modelSettings', 'theme', 'language']

type IsolatedTarget = Target & { isolation: Isolation & { dir: string } }

function isolationGuide({ folder }: Isolation) {
  return `この環境は、作業に必要なフォルダーだけを見せる隔離環境です。環境についての説明がほかにあっても、こちらを優先してください。

- 書き込めるのは \`${folder}\` の中だけです。ほかに見えるフォルダーは読み取り専用です
- インターネットには接続できず、パッケージの追加はできません
- 成果物は、ビルドせずにブラウザーでそのまま開ける HTML、CSS、JavaScript にしてください
- 開発サーバーを起動しても、利用者からは見えません
`
}

function readGuide(path: string) {
  return existsSync(path) ? '\n' + readFileSync(path, 'utf8') : ''
}

function prepareHome({ cwd, isolation }: IsolatedTarget) {
  const { dir, contextDir } = isolatedClaudeHome(isolation.dir)
  rmSync(dir + '/sessions', { recursive: true, force: true })
  for (const path of [contextDir, dir + '/skills', isolation.dir + '/home/.agents'])
    mkdirSync(path, { recursive: true, mode: 0o700 })
  const config = dir + '/.claude.json'
  if (!existsSync(config))
    writeSettings(config, {
      hasCompletedOnboarding: true,
      projects: { [cwd]: { hasTrustDialogAccepted: true } },
    })
  const settings = readSettings<Record<string, unknown>>(claudeHome + '/settings.json', {})
  writeSettings(dir + '/settings.json', {
    ...Object.fromEntries(sharedSettings.map((key) => [key, settings[key]])),
    skipDangerousModePermissionPrompt: true,
  })
  writeFileSync(
    dir + '/CLAUDE.md',
    isolationGuide(isolation) + readGuide(claudeHome + '/CLAUDE.md'),
  )
}

function prepareMasks({ cwd, isolation }: IsolatedTarget) {
  const emptyFile = isolation.dir + '/empty-file'
  const emptyFolder = isolation.dir + '/empty-folder'
  writeFileSync(emptyFile, '')
  mkdirSync(emptyFolder, { recursive: true })
  return (isolation.masked ?? []).flatMap((path) => {
    const entry = lstatSync(cwd + '/' + path, { throwIfNoEntry: false })
    if (!entry) return []
    return [`${entry.isDirectory() ? emptyFolder : emptyFile}:${cwd}/${path}:ro`]
  })
}

function readOnlyIfPresent(path: string, inside: string) {
  return existsSync(path) ? [`${path}:${inside}:ro`] : []
}

function mounts(dir: string, agent: IsolatedTarget, claude: string) {
  const { cwd, isolation } = agent
  const attachments = isolation.dir + '/attachments'
  mkdirSync(attachments, { recursive: true, mode: 0o700 })
  return [
    `${isolation.dir}/view:${cwd}:ro`,
    `${cwd}/${isolation.folder}:${cwd}/${isolation.folder}`,
    ...prepareMasks(agent),
    `${isolation.dir}/home:${homeInside}`,
    `${relayDir(dir, agent.id)}:/relay:ro`,
    `${attachments}:${dir}/attachments:ro`,
    `${claude}:/usr/local/bin/claude:ro`,
    `${plugin}:${pluginInside}:ro`,
    ...readOnlyIfPresent(claudeHome + '/skills', claudeHomeInside + '/skills'),
    ...readOnlyIfPresent(homedir() + '/.agents', homeInside + '/.agents'),
    ...readOnlyIfPresent('/etc/localtime', '/etc/localtime'),
  ]
}

function isolatedLaunch(agent: Target) {
  return launchCommand({ ...agent, compactionPostponed: undefined })
}

export function requireIsolation(dir: string) {
  const { claude } = readIsolationSettings(dir)
  if (!claude.enabled) throw new IsolationError('Claude Code の隔離モードがオフです')
  if (!claude.tokenRegisteredAt) throw new IsolationError('長期トークンが未登録です')
  if (!readClaudeToken(dir))
    throw new IsolationError('長期トークンを読み出せません。登録し直してください')
}

export async function prepareIsolatedCommand(
  agent: Target,
  resumedThread: string | undefined,
  dir = authDir,
) {
  const target = agent as IsolatedTarget
  const { cwd, isolation } = target
  requireIsolation(dir)
  if (cwd.includes(':')) throw new IsolationError('パスに「:」を含むフォルダーは隔離できません')
  if (!existsSync(cwd + '/' + isolation.folder))
    throw new IsolationError(`${isolation.folder} が見つかりません`)
  const claude = Bun.which('claude', { PATH: process.env.PATH })
  if (!claude) throw new IsolationError('claude コマンドが見つかりません')
  const image = await prepareImage()
  prepareHome(target)
  await startRelay(dir, agent.id)
  await Bun.$`docker rm -f ${agent.name}`.quiet().nothrow()
  const [, ...launchArgs] = isolatedLaunch(agent)
  return [
    ...['docker', 'run', '-it', '--rm', '--init', '--name', agent.name],
    ...['--network', 'none', '--read-only', '--tmpfs', '/tmp:mode=1777'],
    ...['--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--pids-limit', '512'],
    ...['--user', `${process.getuid!()}:${process.getgid!()}`],
    ...['-e', 'TERM', '-e', 'COLORTERM'],
    ...['-e', `CLAUDE_CONFIG_DIR=${claudeHomeInside}`],
    ...['-e', 'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1'],
    ...mounts(dir, target, realpathSync(claude)).flatMap((mount) => ['-v', mount]),
    ...['-w', cwd, image, 'claude', ...launchArgs],
    '--settings',
    JSON.stringify({ env: { HWCX_CONTEXT_DIR: claudeHomeInside + '/hwcx-context' } }),
    ...['--plugin-dir', pluginInside],
    ...systemPromptArgs(agent.cli, readSystemPromptSettings(dir).text),
    ...(resumedThread ? ['--resume', resumedThread] : []),
    ...(!resumedThread && isolation.unsentTask ? ['--', isolation.unsentTask] : []),
  ]
}

export function matchesIsolatedCommand(agent: Target, launchedArgs: string[]) {
  const name = launchedArgs.indexOf('--name')
  const start = launchedArgs.indexOf('claude')
  const expected = isolatedLaunch(agent)
  return (
    launchedArgs[0] === 'docker' &&
    launchedArgs[name + 1] === agent.name &&
    start > 0 &&
    expected.every((arg, i) => launchedArgs[start + i] === arg)
  )
}

export async function removeContainer({ id, name }: Pick<Target, 'id' | 'name'>) {
  await Bun.$`docker rm -f ${name}`.quiet().nothrow()
  await stopRelay(id)
}
