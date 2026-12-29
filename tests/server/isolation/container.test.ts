import { afterEach, beforeEach, expect, test } from 'bun:test'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { findExecutable, removeContainer } from '../../../src/server/isolation/container'
import { withCodexReader } from '../../../src/server/isolation/codex-program'

const agent = { id: 'a'.repeat(24), name: 'hwcx-' + 'a'.repeat(24) }
const originalPath = process.env.PATH
let bin: string

beforeEach(() => {
  bin = mkdtempSync(tmpdir() + '/hwcx-docker-')
  process.env.PATH = bin + ':' + originalPath
})

afterEach(() => {
  process.env.PATH = originalPath
  rmSync(bin, { recursive: true, force: true })
})

function fakeDocker(list: string) {
  writeFileSync(bin + '/docker', `#!/bin/sh\n[ "$1" = rm ] && exit 1\n${list}\n`)
  chmodSync(bin + '/docker', 0o755)
}

test('A container counts as removed only when Docker confirms that it is gone', async () => {
  fakeDocker('exit 0')
  await removeContainer(agent)
  fakeDocker(`[ -e ${bin}/seen ] && exit 0; touch ${bin}/seen; echo 0123456789ab`)
  await removeContainer(agent)
  fakeDocker('echo 0123456789ab')
  await expect(removeContainer(agent)).rejects.toThrow('終了できませんでした')
  fakeDocker('exit 1')
  await expect(removeContainer(agent)).rejects.toThrow('終了できませんでした')
})

test('A container that read the history is removed even when the reading fails', async () => {
  const state = bin + '/running'
  writeFileSync(
    bin + '/docker',
    `#!/bin/sh
case "$1 $2" in
  'container ls') echo "$5" >> ${bin}/filters; cat ${state} 2>/dev/null; exit 0 ;;
  'rm -f') echo "$3" >> ${bin}/removed; rm ${state} ;;
esac`,
  )
  chmodSync(bin + '/docker', 0o755)
  mkdirSync(bin + '/vendor/bin', { recursive: true })
  writeFileSync(bin + '/vendor/bin/codex', '')
  chmodSync(bin + '/vendor/bin/codex', 0o755)
  symlinkSync(bin + '/vendor/bin/codex', bin + '/codex')
  writeFileSync(state, '0123456789ab')
  let name = ''
  const reading = withCodexReader({ dir: bin + '/isolated/' + agent.id }, async (command) => {
    name = command[command.indexOf('--name') + 1]!
    throw new Error('timed out')
  })
  await expect(reading).rejects.toThrow('timed out')
  expect(name).toStartWith(agent.name + '-reader-')
  while (existsSync(state)) await Bun.sleep(5)
  expect(readFileSync(bin + '/removed', 'utf8')).toBe('0123456789ab\n')
  expect(readFileSync(bin + '/filters', 'utf8')).toContain(`name=^/${name}$`)
})

test('Reading the history of an agent without a browser does not give it one', async () => {
  fakeDocker('exit 0')
  mkdirSync(bin + '/vendor/bin', { recursive: true })
  writeFileSync(bin + '/vendor/bin/codex', '')
  chmodSync(bin + '/vendor/bin/codex', 0o755)
  symlinkSync(bin + '/vendor/bin/codex', bin + '/codex')
  const commandFor = (browserDisabled: boolean) =>
    withCodexReader({ dir: bin + '/isolated', browserDisabled }, async (command) => command)
  const limited = await commandFor(true)
  expect(limited.join(' ')).toContain('"target=/opt/ms-playwright","readonly"')
  expect(limited.slice(-8)).toEqual([
    'python3',
    '-I',
    '-S',
    '/opt/hwcx/limit-programs.py',
    '/usr:/opt/hwcx',
    'codex',
    'app-server',
    '--stdio',
  ])
  const usual = await commandFor(false)
  expect(usual.join(' ')).not.toContain('/opt/ms-playwright')
  expect(usual).not.toContain('python3')
})

test('The program behind a wrapper script is mounted instead of the script', () => {
  const program = bin + '/real-agy'
  writeFileSync(program, Buffer.alloc(20_000))
  writeFileSync(bin + '/agy', `#!/bin/sh\nexport A=1\nexec ${program} "$@"\n`)
  chmodSync(bin + '/agy', 0o755)
  expect(findExecutable('agy', bin)).toBe(program)
  rmSync(program)
  expect(() => findExecutable('agy', bin)).toThrow('本体が見つかりません')
  rmSync(bin + '/agy')
  expect(() => findExecutable('agy', bin)).toThrow('コマンドが見つかりません')
})
