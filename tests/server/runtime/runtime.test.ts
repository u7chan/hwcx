import { expect, test } from 'bun:test'
import { osNameFromRelease, versionFromOutput } from '../../../src/server/runtime/runtime'

test('tool versions are read from the first version number each CLI prints', () => {
  expect(versionFromOutput('git version 2.53.0')).toBe('2.53.0')
  expect(versionFromOutput('v26.15.0')).toBe('26.15.0')
  expect(versionFromOutput('jq-1.8.1')).toBe('1.8.1')
  expect(versionFromOutput('Docker version 29.10.2, build 57d3ebd')).toBe('29.10.2')
  expect(versionFromOutput('gh version 2.108.0 (2026-12-16)')).toBe('2.108.0')
  expect(versionFromOutput('curl 8.18.0 (x86_64-pc-linux-gnu) libcurl/8.18.0 OpenSSL/3.5.5')).toBe(
    '8.18.0',
  )
  expect(versionFromOutput('chezmoi version v2.75.0, commit 2db10fb')).toBe('2.75.0')
  expect(versionFromOutput('unknown')).toBeNull()
})

test('the OS name comes from PRETTY_NAME in os-release', () => {
  expect(osNameFromRelease('NAME="Ubuntu"\nPRETTY_NAME="Ubuntu 26.04.1 LTS"\nID=ubuntu\n')).toBe(
    'Ubuntu 26.04.1 LTS',
  )
  expect(osNameFromRelease('PRETTY_NAME=Alpine\n')).toBe('Alpine')
  expect(osNameFromRelease('')).toBeNull()
})
