import { existsSync, realpathSync } from 'node:fs'
import { dirname } from 'node:path'
import { confinement, environment, mount } from './docker-args'
import { prepareImage } from './image'
import { IsolationError } from './isolation-error'
import { homeInside, isolatedHome, optInside } from './paths'

const programInside = optInside + '/codex'
const nativeCommand = '/bin/codex'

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

export async function codexReaderCommand(agentDir: string) {
  const { source, target } = findCodexProgram()
  return [
    ...['docker', 'run', '-i', '--rm', '--init', ...confinement],
    ...environment(codexEnvironment),
    ...mount(isolatedHome(agentDir), homeInside, { writable: true }),
    ...mount(source, target),
    ...['-w', '/', '--entrypoint', 'codex', await prepareImage(), 'app-server', '--stdio'],
  ]
}
