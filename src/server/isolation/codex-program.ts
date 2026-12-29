import { existsSync, realpathSync } from 'node:fs'
import { basename, dirname } from 'node:path'
import type { Isolation } from '../../shared/isolation'
import { browserLimits } from './browser'
import { confinement, environment, forceRemoveContainers, mount } from './docker'
import { prepareImage } from './image'
import { IsolationError } from './isolation-error'
import { homeInside, isolatedHome, optInside } from './paths'

const programInside = optInside + '/codex'
const nativeCommand = '/bin/codex'
export const readerSuffix = '-reader-'

export const codexEnvironment = { PATH: `${programInside}/bin:/usr/local/bin:/usr/bin:/bin` }

function packagedProgram(launcher: string) {
  const codexPackage = dirname(dirname(launcher))
  const platformPackage = `codex-linux-${process.arch}`
  const folders = [
    codexPackage + '/node_modules/@openai/' + platformPackage,
    dirname(codexPackage) + '/' + platformPackage,
    codexPackage,
  ]
  const packaged = folders.map((folder) => folder + '/vendor').filter(existsSync)
  for (const vendor of packaged)
    for (const command of new Bun.Glob('*' + nativeCommand).scanSync({ cwd: vendor }))
      return vendor + '/' + command
}

export function findCodexProgram(path = process.env.PATH) {
  const command = Bun.which('codex', { PATH: path })
  if (!command) throw new IsolationError('codex コマンドが見つかりません')
  const launcher = realpathSync(command)
  const program = launcher.endsWith(nativeCommand) ? launcher : packagedProgram(launcher)
  if (!program) throw new IsolationError('Codex の本体が見つかりません')
  return { source: program.slice(0, -nativeCommand.length), target: programInside }
}

export async function withCodexReader<T>(
  isolation: Pick<Isolation, 'browserDisabled'> & { dir: string },
  read: (command: string[]) => Promise<T>,
) {
  const { source, target } = findCodexProgram()
  const name = 'hwcx-' + basename(isolation.dir) + readerSuffix + crypto.randomUUID()
  const { mounts, launcher } = browserLimits(isolation)
  const command = [
    ...['docker', 'run', '-i', '--rm', '--init', '--name', name, ...confinement],
    ...environment(codexEnvironment),
    ...mount(isolatedHome(isolation.dir), homeInside, { writable: true }),
    ...mount(source, target),
    ...mounts,
    ...['-w', '/', '--entrypoint', 'env', await prepareImage()],
    ...[...launcher, 'codex', 'app-server', '--stdio'],
  ]
  try {
    return await read(command)
  } finally {
    void forceRemoveContainers(name).catch((error) => console.error('codex reader', name, error))
  }
}
