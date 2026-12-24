import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { uncommittedChanges } from '../../../src/server/projects/repositories'

async function withRepository(run: (root: string, dir: string) => Promise<void>) {
  const dir = mkdtempSync(tmpdir() + '/hwcx-changes-')
  try {
    const root = dir + '/repo'
    await Bun.$`git init -q -b main ${root}`
    await Bun.write(root + '/tracked', 'original\n')
    await Bun.write(root + '/folder/file', 'original\n')
    await Bun.$`git -C ${root} add .`
    await Bun.$`git -C ${root} -c user.name=test -c user.email=test@example.org commit -qm init`
    await run(root, dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('staging different content changes the fingerprint even if the file is untouched', () =>
  withRepository(async (root, dir) => {
    const stage = async (text: string) => {
      await Bun.write(dir + '/staged', text)
      const blob = (await Bun.$`git -C ${root} hash-object -w ${dir + '/staged'}`.text()).trim()
      await Bun.$`git -C ${root} update-index --cacheinfo ${`100644,${blob},tracked`}`
    }
    await Bun.write(root + '/tracked', 'working\n')
    await stage('first\n')
    const before = await uncommittedChanges(root)
    expect(await uncommittedChanges(root)).toEqual(before!)
    await stage('second\n')
    const after = await uncommittedChanges(root)
    expect(after!.paths).toEqual(before!.paths)
    expect(after!.fingerprint).not.toBe(before!.fingerprint)
  }))

test('a tracked folder replaced by a file is listed', () =>
  withRepository(async (root) => {
    rmSync(root + '/folder', { recursive: true })
    await Bun.write(root + '/folder', 'file')
    expect(await uncommittedChanges(root)).toMatchObject({
      count: 2,
      paths: ['folder/file', 'folder'],
      containsRepository: false,
    })
  }))

test('untracked repositories and initialized submodules are reported', () =>
  withRepository(async (root, dir) => {
    await Bun.$`git init -q ${root}/nested`
    expect(await uncommittedChanges(root)).toMatchObject({
      paths: ['nested/'],
      containsRepository: true,
    })
    rmSync(root + '/nested', { recursive: true })
    await Bun.$`git clone -q ${root} ${dir}/library`
    await Bun.$`git -C ${root} -c protocol.file.allow=always submodule add -q ${dir}/library module`.quiet()
    expect((await uncommittedChanges(root))!.containsRepository).toBe(true)
    await Bun.$`git -C ${root} submodule deinit -q -f module`
    expect((await uncommittedChanges(root))!.containsRepository).toBe(false)
  }))
