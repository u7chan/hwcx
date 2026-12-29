import { afterEach, beforeEach, expect, test } from 'bun:test'
import { chmodSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'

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
  const { stdout, exitCode } = Bun.spawnSync(['python3', limiter, allowed, ...command])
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
