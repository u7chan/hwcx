import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { dirname } from 'node:path'
import { isolationUnavailableReason, type GivenTools, type Isolation } from '../../shared/isolation'
import { providerLabels, type Provider } from '../../shared/project'
import { authDir } from '../auth/credentials'
import type { Target } from '../projects/agents'
import { launchCommand } from '../providers/commands'
import { findWithheld, requireRealFolder } from './folders'
import { generatedInside, makeGeneratedDir } from './generated-files'
import { prepareImage } from './image'
import { optInside, type IsolatedTarget } from './isolated-cli'
import { isolatedCli } from './isolated-clis'
import { IsolationError } from './isolation-error'
import { homeInside, isolatedHome } from './paths'
import { offerCredentials, relayDir, startRelay, stopRelay } from './relays'
import { readIsolationSettings } from './settings'

const configInside = optInside + '/config'
const sharedInside = optInside + '/shared'
const maxWrapperBytes = 16 * 1024

function toolGuide(tools: GivenTools[]) {
  const names = tools.flatMap((item) => item.tools.map((tool) => `\`${tool}\`（${item.server}）`))
  return `- 使える MCP のツールは ${names.join('、')} です。呼び出した内容は記録されます
- ツールが作った画像や音声は、読み取り専用の \`${generatedInside}\` に保存されます。作品で使うものは、作品のフォルダーにコピーしてください
`
}

function isolationGuide({ folder, tools }: Isolation) {
  return `この環境は、作業に必要なフォルダーだけを見せる隔離環境です。環境についての説明がほかにあっても、こちらを優先してください。

- 書き込めるのは \`${folder}\` の中だけです。ほかに見えるフォルダーは読み取り専用です
- 接続できるのは CLI の提供元だけです。Web 検索が使えても、ページを開くことやパッケージの追加はできません
- 成果物は、ビルドせずにブラウザーでそのまま開ける HTML、CSS、JavaScript にしてください
- 作品で使う画像などの素材は、作品のフォルダーの中に置き、相対パスで参照してください
- 開発サーバーを起動しても、利用者からは見えません
${tools ? toolGuide(tools) : ''}`
}

function prepareConfig(agent: IsolatedTarget, dir: string) {
  const config = agent.isolation.dir + '/config'
  rmSync(config, { recursive: true, force: true })
  mkdirSync(isolatedHome(agent.isolation.dir), { recursive: true, mode: 0o700 })
  const files = isolatedCli(agent.cli).homeFiles(agent, isolationGuide(agent.isolation), dir)
  for (const [kind, contents] of Object.entries(files))
    for (const [path, content] of Object.entries(contents)) {
      const file = [config, kind, path].join('/')
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
      writeFileSync(file, content, { mode: 0o600 })
    }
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

async function mounts(dir: string, agent: IsolatedTarget, executable: string) {
  const { cwd, isolation } = agent
  const { sharedFolders, toolFolders = [] } = isolatedCli(agent.cli)
  const edited = await requireRealFolder(cwd, isolation.folder)
  const attachments = isolation.dir + '/attachments'
  mkdirSync(attachments, { recursive: true, mode: 0o700 })
  return [
    ...mount(isolation.dir + '/view', cwd),
    ...mount(edited, cwd + '/' + isolation.folder, { writable: true }),
    ...(await maskWithheld(agent)),
    ...mount(prepareConfig(agent, dir), configInside),
    ...mount(isolatedHome(isolation.dir), homeInside, { writable: true }),
    ...mount(relayDir(dir, agent.id), '/relay'),
    ...mount(attachments, dir + '/attachments'),
    ...(isolation.tools ? mount(makeGeneratedDir(isolation.dir), generatedInside) : []),
    ...mount(executable, '/usr/local/bin/' + agent.cli),
    ...toolFolders.flatMap(({ source, target }) => mount(source, target)),
    ...sharedFolders.flatMap(({ source, path }) =>
      mountIfPresent(source, sharedInside + '/' + path),
    ),
    ...mountIfPresent('/etc/localtime', '/etc/localtime'),
  ]
}

function wrappedExecutable(path: string) {
  if (statSync(path).size > maxWrapperBytes) return path
  const wrapper = readFileSync(path, 'utf8')
  return /^\s*exec\s+"?(\/[^\s"]+)/m.exec(wrapper)?.[1]
}

export function findExecutable(cli: Provider, path = process.env.PATH) {
  const command = Bun.which(cli, { PATH: path })
  if (!command) throw new IsolationError(`${cli} コマンドが見つかりません`)
  const executable = wrappedExecutable(realpathSync(command))
  if (!executable || !existsSync(executable))
    throw new IsolationError(`${providerLabels[cli]} の本体が見つかりません`)
  return realpathSync(executable)
}

function isolatedLaunch(agent: Target) {
  return launchCommand({ ...agent, compactionPostponed: undefined })
}

export function requireIsolation(dir: string, cli: Provider) {
  const reason = isolationUnavailableReason(readIsolationSettings(dir), cli)
  if (reason) throw new IsolationError(reason)
  return isolatedCli(cli).credentials(dir)
}

export async function prepareIsolatedCommand(
  agent: Target,
  resumedThread: string | undefined,
  dir = authDir,
) {
  const target = agent as IsolatedTarget
  const { cli, cwd, isolation } = target
  const credentials = requireIsolation(dir, cli)
  const { env, options } = isolatedCli(cli)
  const executable = findExecutable(cli)
  const image = await prepareImage()
  await removeContainer(agent)
  await startRelay(dir, target)
  const mountArgs = await mounts(dir, target, executable)
  offerCredentials(agent.id, credentials)
  const task = resumedThread ? undefined : isolation.unsentTask
  return [
    ...['docker', 'run', '-it', '--rm', '--init', '--name', agent.name],
    ...['--network', 'none', '--read-only', '--tmpfs', '/tmp:mode=1777'],
    ...['--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--pids-limit', '512'],
    ...['--user', `${process.getuid!()}:${process.getgid!()}`],
    ...['-e', 'TERM', '-e', 'COLORTERM'],
    ...Object.entries(env).flatMap(([name, value]) => ['-e', `${name}=${value}`]),
    ...mountArgs,
    ...['-w', cwd, image],
    ...isolatedLaunch(agent),
    ...options(target, { dir, resumedThread, task }),
  ]
}

export function matchesIsolatedCommand(agent: Target, launchedArgs: string[]) {
  const name = launchedArgs.indexOf('--name')
  const start = launchedArgs.indexOf(agent.cli)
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
