import { afterEach, beforeEach, expect, test } from 'bun:test'
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { replaceInHome } from '../../../isolation/home-folder'

let dir: string
let home: string
let work: string

beforeEach(() => {
  dir = mkdtempSync(tmpdir() + '/hwcx-home-')
  home = dir + '/home'
  work = dir + '/work'
  mkdirSync(home)
  mkdirSync(work)
})

afterEach(() => rmSync(dir, { recursive: true, force: true }))

const putLogin = () =>
  replaceInHome(home, '.gemini/antigravity-cli/login', (target) => writeFile(target, 'secret'))

test('A login never follows a folder that was replaced with a link', async () => {
  writeFileSync(work + '/index.html', 'work')
  mkdirSync(home + '/.gemini')
  symlinkSync(work, home + '/.gemini/antigravity-cli')
  await putLogin()
  expect(readdirSync(work)).toEqual(['index.html'])
  expect(lstatSync(home + '/.gemini/antigravity-cli').isDirectory()).toBe(true)
  rmSync(home + '/.gemini', { recursive: true })
  symlinkSync(work, home + '/.gemini')
  await putLogin()
  expect(readdirSync(work)).toEqual(['index.html'])
  expect(readFileSync(home + '/.gemini/antigravity-cli/login', 'utf8')).toBe('secret')
})

test('A link in place of the file is replaced, and other files stay', async () => {
  mkdirSync(home + '/.gemini/antigravity-cli', { recursive: true })
  writeFileSync(home + '/.gemini/antigravity-cli/history.jsonl', 'kept')
  writeFileSync(work + '/stolen', 'before')
  symlinkSync(work + '/stolen', home + '/.gemini/antigravity-cli/login')
  await putLogin()
  expect(readFileSync(work + '/stolen', 'utf8')).toBe('before')
  expect(readdirSync(home + '/.gemini/antigravity-cli').sort()).toEqual(['history.jsonl', 'login'])
})
