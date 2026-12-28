import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test'
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  rmSync,
  symlinkSync,
} from 'node:fs'
import { nameOutputFolder } from '../../../src/server/isolation/output-folder'
import { savedAgents } from '../../../src/server/projects/agents'
import { createSandbox } from '../../helpers'

const id = 'd'.repeat(24)
const temporary = '.hwcx-temporary'
let dir: string
let root: string
let view: string

beforeEach(async () => {
  dir = await createSandbox()
  root = dir + '/sandbox'
  view = `${dir}/isolated/${id}/view`
  mkdirSync(`${root}/${temporary}`)
  mkdirSync(`${view}/${temporary}`, { recursive: true })
  const isolation = {
    sourceAgentId: 'claude',
    agentCreatesFolder: true,
    folder: temporary,
    shown: [],
  }
  await Bun.write(
    dir + '/agents.json',
    JSON.stringify([
      { id, projectId: 'sandbox', provider: 'claude', worktreeId: 'main', name: 'new', isolation },
    ]),
  )
})

afterEach(() => {
  chmodSync(dir, 0o700)
  rmSync(dir, { recursive: true, force: true })
})

function expectUnchanged() {
  expect(readdirSync(view)).toEqual([temporary])
  expect(savedAgents(dir)[0]!.isolation!.folder).toBe(temporary)
}

test('A folder name can have up to 64 characters', () => {
  expect(nameOutputFolder(dir, id, 'a'.repeat(65))).toBe(false)
  expectUnchanged()
  expect(nameOutputFolder(dir, id, 'a'.repeat(64))).toBe(true)
})

test('An existing folder is not taken over even when it is empty', () => {
  mkdirSync(root + '/taken')
  const { ino } = lstatSync(root + '/taken')
  expect(nameOutputFolder(dir, id, 'taken')).toBe(false)
  expect(lstatSync(root + '/taken').ino).toBe(ino)
  expect(existsSync(`${root}/${temporary}`)).toBe(true)
  expectUnchanged()
})

test('A folder that was replaced by a link is not renamed', () => {
  rmSync(`${root}/${temporary}`, { recursive: true })
  symlinkSync(dir, `${root}/${temporary}`)
  expect(nameOutputFolder(dir, id, 'game')).toBe(false)
  expect(existsSync(root + '/game')).toBe(false)
  expectUnchanged()
})

test('Both folders get their old names back when the new name cannot be saved', () => {
  const errors = spyOn(console, 'error').mockImplementation(() => {})
  chmodSync(dir, 0o500)
  expect(nameOutputFolder(dir, id, 'game')).toBe(false)
  errors.mockRestore()
  expect(existsSync(root + '/game')).toBe(false)
  expect(existsSync(`${root}/${temporary}`)).toBe(true)
  expectUnchanged()
})
