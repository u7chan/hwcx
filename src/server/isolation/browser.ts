import { mkdirSync } from 'node:fs'
import type { Isolation } from '../../shared/isolation'
import { mount } from './docker'
import { optInside } from './paths'

const browserInside = '/opt/ms-playwright'
const programLimiter = [
  'python3',
  '-I',
  '-S',
  optInside + '/limit-programs.py',
  '/usr:' + optInside,
]

export function browserLimits({
  dir,
  browserDisabled,
}: Pick<Isolation, 'browserDisabled'> & { dir: string }) {
  if (!browserDisabled) return { mounts: [], launcher: [] }
  const emptyFolder = dir + '/hidden-browser'
  mkdirSync(emptyFolder, { recursive: true })
  return { mounts: mount(emptyFolder, browserInside), launcher: programLimiter }
}
