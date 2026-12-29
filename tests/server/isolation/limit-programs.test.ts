import { afterEach, beforeEach, expect, test } from 'bun:test'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { browserLimits } from '../../../src/server/isolation/browser'

const limiter = import.meta.dir + '/../../../isolation/limit-programs.py'
let folder: string

beforeEach(() => {
  folder = mkdtempSync(tmpdir() + '/hwcx-programs-')
  writeFileSync(folder + '/downloaded', '#!/bin/sh\necho "$1"\n')
  chmodSync(folder + '/downloaded', 0o755)
  symlinkSync(folder + '/downloaded', folder + '/link')
})

afterEach(() => rmSync(folder, { recursive: true, force: true }))

function run(allowed: string, ...command: string[]) {
  const { launcher } = browserLimits({ dir: folder, browserDisabled: true })
  const python = launcher.slice(0, launcher.indexOf('/opt/hwcx/limit-programs.py'))
  const { stdout, exitCode } = Bun.spawnSync([...python, limiter, allowed, ...command], {
    env: { ...process.env, HOME: folder },
  })
  return { output: stdout.toString().trim(), exitCode }
}

test('Only programs in the allowed folders run, also from a child process', () => {
  const downloaded = folder + '/downloaded'
  expect(run('/usr:' + folder, 'sh', '-c', `${downloaded} ran`).output).toBe('ran')
  expect(run('/usr', 'sh', '-c', 'echo shell; /usr/bin/echo ran').output).toBe('shell\nran')
  for (const path of [downloaded, folder + '/link']) {
    expect(run('/usr', path, 'ran').output).toBe('')
    expect(run('/usr', 'sh', '-c', `sh -c '${path} ran'`)).toEqual({ output: '', exitCode: 126 })
  }
})

test('Nothing starts when the limit cannot be applied', () => {
  expect(run('/usr:' + folder + '/missing', 'echo', 'ran').output).toBe('')
})

test('Code left in the home by an earlier run does not start before the limit', () => {
  const env = { ...process.env, HOME: folder }
  const userSite = Bun.spawnSync(['python3', '-m', 'site', '--user-site'], { env })
    .stdout.toString()
    .trim()
  expect(userSite).toStartWith(folder)
  mkdirSync(userSite, { recursive: true })
  writeFileSync(userSite + '/usercustomize.py', 'print("planted", flush=True)')
  writeFileSync(userSite + '/planted.pth', 'import sys; print("planted", flush=True)\n')
  expect(Bun.spawnSync(['python3', '-c', ''], { env }).stdout.toString()).toContain('planted')
  expect(run('/usr', 'echo', 'ran').output).toBe('ran')
})
