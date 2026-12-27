import { existsSync, readFileSync } from 'node:fs'
import { hostname, release, userInfo } from 'node:os'
import type { Runtime, RuntimeTool } from '../../shared/runtime'

const tools: { name: string; commands: string[] }[] = [
  { name: 'Node', commands: ['node'] },
  { name: 'npm', commands: ['npm'] },
  { name: 'Python', commands: ['python3'] },
  { name: 'uv', commands: ['uv'] },
  { name: 'git', commands: ['git'] },
  { name: 'gh', commands: ['gh'] },
  { name: 'curl', commands: ['curl'] },
  { name: 'jq', commands: ['jq'] },
  { name: 'ripgrep', commands: ['rg'] },
  { name: 'fd', commands: ['fd', 'fdfind'] },
  { name: 'Docker', commands: ['docker'] },
  { name: 'chezmoi', commands: ['chezmoi'] },
  { name: 'playwright-cli', commands: ['playwright-cli'] },
]

export function versionFromOutput(output: string) {
  return output.match(/\d+\.\d+(?:\.\d+)?(?:-[\w.]+)?/)?.[0] ?? null
}

export function osNameFromRelease(text: string) {
  return text.match(/^PRETTY_NAME="?([^"\n]*)"?$/m)?.[1] ?? null
}

async function run(command: string[]) {
  try {
    const child = Bun.spawn(command, { stdout: 'pipe', stderr: 'pipe', timeout: 5000 })
    const [stdout, stderr] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ])
    return (await child.exited) === 0 ? stdout || stderr : null
  } catch {
    return null
  }
}

function installedCommand(commands: string[]) {
  return commands.find((command) => Bun.which(command))
}

let environmentDescription: string | undefined

export function describeEnvironment() {
  environmentDescription ??= buildEnvironmentDescription()
  return environmentDescription
}

function buildEnvironmentDescription() {
  const { username } = userInfo()
  const osRelease = existsSync('/etc/os-release') ? readFileSync('/etc/os-release', 'utf8') : ''
  const os = (osNameFromRelease(osRelease) ?? process.platform).replace(/(\d+\.\d+)\.\d+/, '$1')
  const groups = Bun.spawnSync(['id', '-Gn'])
    .stdout.toString()
    .trim()
    .split(/\s+/)
    .filter((group) => group && group !== username)
  const user = [
    'ユーザー ' + username,
    Bun.which('sudo') ? 'sudo あり' : 'sudo なし',
    ...(groups.length ? [groups.join(', ') + ' グループに所属'] : []),
  ]
  const commands = tools.map(({ commands }) => installedCommand(commands)).filter(Boolean)
  return [
    '実行環境: ' + (existsSync('/.dockerenv') ? `Docker コンテナ（${os}）` : os),
    '- ' + user.join('、'),
    '- 使えるコマンド: ' + ['bun', ...commands].join(', '),
  ].join('\n')
}

async function toolVersion({ name, commands }: (typeof tools)[number]) {
  const path = installedCommand(commands)
  if (!path) return null
  const version = versionFromOutput((await run([path, '--version'])) ?? '')
  return version ? { name: path === 'fdfind' ? path : name, version } : null
}

export async function readRuntime(isolated = false): Promise<Runtime> {
  const user = userInfo()
  const [osRelease, groups, versions] = await Promise.all([
    Bun.file('/etc/os-release')
      .text()
      .catch(() => ''),
    run(['id', '-Gn']),
    Promise.all(tools.map(toolVersion)),
  ])
  return {
    bun: Bun.version,
    os: osNameFromRelease(osRelease) ?? process.platform,
    hostname: isolated ? undefined : hostname(),
    kernel: release(),
    user: {
      name: user.username,
      uid: user.uid,
      gid: user.gid,
      groups: groups?.trim().split(/\s+/).filter(Boolean) ?? [],
      home: isolated ? (process.env.HOME ?? user.homedir) : user.homedir,
      shell: user.shell,
      hasSudo: !!Bun.which('sudo'),
    },
    tools: versions.filter((tool): tool is RuntimeTool => tool !== null),
  }
}

if (import.meta.main) console.log(JSON.stringify(await readRuntime(true)))
