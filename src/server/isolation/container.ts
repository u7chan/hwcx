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
import { browserLimits } from './browser'
import { readerSuffix } from './codex-program'
import { confinement, environment, forceRemoveContainers, mount } from './docker'
import { findWithheld, requireRealFolder } from './folders'
import { generatedInside, makeGeneratedDir } from './generated-files'
import { prepareImage } from './image'
import type { IsolatedTarget } from './isolated-cli'
import { isolatedCli } from './isolated-clis'
import { IsolationError } from './isolation-error'
import { homeInside, isolatedHome, optInside, sharedInside } from './paths'
import { offerCredentials, relayDir, startRelay, stopRelay } from './relays'
import { readIsolationSettings } from './settings'

const configInside = optInside + '/config'
const maxWrapperBytes = 16 * 1024

function toolGuide(tools: GivenTools[]) {
  const names = tools.flatMap((item) => item.tools.map((tool) => `\`${tool}\`（${item.server}）`))
  return `- 使える MCP のツールは ${names.join('、')} です。呼び出した内容は記録されます
- ツールが作った画像や音声は、読み取り専用の \`${generatedInside}\` に保存されます。コンテンツで使うものは、コンテンツのフォルダーにコピーしてください
`
}

const browserGuide =
  '成果物の表示と動作は `playwright-cli` で確認できます。成果物のフォルダーを `python3 -m http.server 8000 --bind 127.0.0.1` などで配信して開いてください。外部のページは開けません。スクリーンショットは、保存先を指定しなければ `/tmp/playwright-cli` に入ります。成果物のフォルダーには残さないでください'
const browserDisabledGuide =
  'ブラウザーは使えない設定です。`playwright-cli` などでの画面の確認は試さず、確認していないことを報告してください。書き込めるフォルダーに置いたプログラムは直接実行できません。スクリプトは `sh` や `node` などに渡して実行してください'

function isolationGuide({ folder, tools, agentCreatesFolder, browserDisabled }: Isolation) {
  const writeGuide = agentCreatesFolder
    ? '最初に成果物のフォルダー名を自分で決め、curl -fsS --unix-socket /relay/relay.sock -X POST -H "X-Folder: NAME" http://localhost/folder の NAME を希望する名前に置き換えて実行してください。半角英数字と - _ . のみで64文字まで、先頭のドットとハイフンは禁止です。失敗したら別の名前にしてください。成功するとルート直下にその名前のフォルダーが1つ作られます。その中だけに書き込めます'
    : `書き込めるのは \`${folder}\` の中だけです。ほかに見えるフォルダーは読み取り専用です`

  return `この環境は、作業に必要なフォルダーだけを見せる隔離環境です。環境についての説明がほかにあっても、こちらを優先してください。

- ルートに AGENTS.md が見える場合は作業前に読んでください
- ${writeGuide}
- 接続できるのは CLI の提供元だけです。Web 検索が使えても、外部のページを開くことやパッケージの追加はできません
- 成果物は、ビルドせずにブラウザーでそのまま開ける HTML、CSS、JavaScript にしてください
- コンテンツで使う画像などの素材は、コンテンツのフォルダーの中に置き、相対パスで参照してください
- 開発サーバーを起動しても、利用者からは見えません
- ${browserDisabled ? browserDisabledGuide : browserGuide}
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

async function mounts(
  dir: string,
  agent: IsolatedTarget,
  program: { source: string; target: string },
) {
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
    ...browserLimits(isolation).mounts,
    ...(isolation.tools ? mount(makeGeneratedDir(isolation.dir), generatedInside) : []),
    ...mount(program.source, program.target),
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
  const { env, options, program } = isolatedCli(cli)
  const mountedProgram = program?.() ?? {
    source: findExecutable(cli),
    target: '/usr/local/bin/' + cli,
  }
  const image = await prepareImage()
  await removeContainer(agent)
  await startRelay(dir, target)
  const mountArgs = await mounts(dir, target, mountedProgram)
  offerCredentials(agent.id, credentials)
  const task = resumedThread ? undefined : isolation.unsentTask
  return [
    ...['docker', 'run', '-it', '--rm', '--init', '--name', agent.name],
    ...confinement,
    ...['-e', 'TERM', '-e', 'COLORTERM'],
    ...environment(env),
    ...mountArgs,
    ...['-w', cwd, image],
    ...browserLimits(isolation).launcher,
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
  await forceRemoveContainers(`${name}(${readerSuffix}.*)?`)
}
