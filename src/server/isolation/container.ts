import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import type { Isolation } from '../../shared/isolation'
import { authDir } from '../auth/credentials'
import type { Target } from '../projects/agents'
import { claudeHome } from '../providers/cli-homes'
import { launchCommand } from '../providers/commands'
import { readSettings, writeSettings } from '../settings'
import { readSystemPromptSettings, systemPromptArgs } from '../system-prompt/system-prompt'
import { findWithheld, requireRealFolder } from './folders'
import { prepareImage } from './image'
import { IsolationError } from './isolation-error'
import { offerToken, relayDir, startRelay, stopRelay } from './relays'
import { readClaudeToken, readIsolationSettings } from './settings'

const plugin = resolve(import.meta.dir, '../../../claude-mod')
const homeInside = '/home/agent'
const claudeHomeInside = homeInside + '/.claude'
const pluginInside = '/opt/hwcx/claude-mod'
const configInside = '/opt/hwcx/config'
const sharedInside = '/opt/hwcx/shared'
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

function prepareConfig({ cwd, isolation }: IsolatedTarget) {
  const config = isolation.dir + '/config'
  mkdirSync(config, { recursive: true, mode: 0o700 })
  mkdirSync(isolation.dir + '/home', { recursive: true, mode: 0o700 })
  writeSettings(config + '/claude.json', {
    hasCompletedOnboarding: true,
    projects: { [cwd]: { hasTrustDialogAccepted: true } },
  })
  const settings = readSettings<Record<string, unknown>>(claudeHome + '/settings.json', {})
  writeSettings(config + '/settings.json', {
    ...Object.fromEntries(sharedSettings.map((key) => [key, settings[key]])),
    skipDangerousModePermissionPrompt: true,
  })
  writeFileSync(
    config + '/CLAUDE.md',
    isolationGuide(isolation) + readGuide(claudeHome + '/CLAUDE.md'),
  )
  return config
}

function mount(source: string, target: string, { writable = false } = {}) {
  const fields = ['type=bind', `source=${source}`, `target=${target}`]
  if (!writable) fields.push('readonly')
  return ['--mount', fields.map((field) => `"${field.replaceAll('"', '""')}"`).join(',')]
}

function mountIfPresent(source: string, target: string) {
  return existsSync(source) ? mount(source, target) : []
}

async function maskWithheld({ cwd, isolation }: IsolatedTarget) {
  const emptyFile = isolation.dir + '/empty-file'
  const emptyFolder = isolation.dir + '/empty-folder'
  writeFileSync(emptyFile, '')
  mkdirSync(emptyFolder, { recursive: true })
  return (await findWithheld(cwd, isolation.folder)).flatMap(({ path, isFolder }) =>
    mount(isFolder ? emptyFolder : emptyFile, cwd + '/' + path),
  )
}

async function mounts(dir: string, agent: IsolatedTarget, claude: string) {
  const { cwd, isolation } = agent
  const edited = await requireRealFolder(cwd, isolation.folder)
  const attachments = isolation.dir + '/attachments'
  mkdirSync(attachments, { recursive: true, mode: 0o700 })
  return [
    ...mount(isolation.dir + '/view', cwd),
    ...mount(edited, cwd + '/' + isolation.folder, { writable: true }),
    ...(await maskWithheld(agent)),
    ...mount(prepareConfig(agent), configInside),
    ...mount(isolation.dir + '/home', homeInside, { writable: true }),
    ...mount(relayDir(dir, agent.id), '/relay'),
    ...mount(attachments, dir + '/attachments'),
    ...mount(claude, '/usr/local/bin/claude'),
    ...mount(plugin, pluginInside),
    ...mountIfPresent(claudeHome + '/skills', sharedInside + '/.claude/skills'),
    ...mountIfPresent(homedir() + '/.agents', sharedInside + '/.agents'),
    ...mountIfPresent('/etc/localtime', '/etc/localtime'),
  ]
}

function isolatedLaunch(agent: Target) {
  return launchCommand({ ...agent, compactionPostponed: undefined })
}

export function requireIsolation(dir: string) {
  const { claude } = readIsolationSettings(dir)
  if (!claude.enabled) throw new IsolationError('Claude Code の隔離モードがオフです')
  if (!claude.tokenRegisteredAt) throw new IsolationError('長期トークンが未登録です')
  const token = readClaudeToken(dir)
  if (!token) throw new IsolationError('長期トークンを読み出せません。登録し直してください')
  return token
}

export async function prepareIsolatedCommand(
  agent: Target,
  resumedThread: string | undefined,
  dir = authDir,
) {
  const target = agent as IsolatedTarget
  const { cwd, isolation } = target
  const token = requireIsolation(dir)
  const claude = Bun.which('claude', { PATH: process.env.PATH })
  if (!claude) throw new IsolationError('claude コマンドが見つかりません')
  const image = await prepareImage()
  await removeContainer(agent)
  await startRelay(dir, agent.id)
  const mountArgs = await mounts(dir, target, realpathSync(claude))
  offerToken(agent.id, token)
  const [, ...launchArgs] = isolatedLaunch(agent)
  return [
    ...['docker', 'run', '-it', '--rm', '--init', '--name', agent.name],
    ...['--network', 'none', '--read-only', '--tmpfs', '/tmp:mode=1777'],
    ...['--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--pids-limit', '512'],
    ...['--user', `${process.getuid!()}:${process.getgid!()}`],
    ...['-e', 'TERM', '-e', 'COLORTERM'],
    ...['-e', `CLAUDE_CONFIG_DIR=${claudeHomeInside}`],
    ...['-e', 'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1'],
    ...mountArgs,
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
  await stopRelay(id)
  await Bun.$`docker rm -f ${name}`.quiet().nothrow()
  const sameName = `name=^/${name}$`
  const remaining = await Bun.$`docker container ls -aq --filter ${sameName}`.quiet().nothrow()
  if (remaining.exitCode !== 0 || remaining.text().trim())
    throw new IsolationError(
      '隔離環境を終了できませんでした。Docker の状態を確認してからお試しください',
    )
}
