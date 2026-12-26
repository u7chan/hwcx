import { afterEach, beforeEach, expect, test } from 'bun:test'
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { removeContainer } from '../../../src/server/isolation/container'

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
  fakeDocker('echo 0123456789ab')
  await expect(removeContainer(agent)).rejects.toThrow('終了できませんでした')
  fakeDocker('exit 1')
  await expect(removeContainer(agent)).rejects.toThrow('終了できませんでした')
})
