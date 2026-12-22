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

async function toolVersion({ name, commands }: (typeof tools)[number]) {
  const path = commands.map((command) => Bun.which(command)).find(Boolean)
  if (!path) return null
  const version = versionFromOutput((await run([path, '--version'])) ?? '')
  return version ? { name, version } : null
}

export async function readRuntime(): Promise<Runtime> {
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
    hostname: hostname(),
    kernel: release(),
    user: {
      name: user.username,
      uid: user.uid,
      gid: user.gid,
      groups: groups?.trim().split(/\s+/).filter(Boolean) ?? [],
      home: user.homedir,
      shell: user.shell,
      hasSudo: !!Bun.which('sudo'),
    },
    tools: versions.filter((tool): tool is RuntimeTool => tool !== null),
  }
}
