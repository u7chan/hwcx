import { lstatSync } from 'node:fs'
import { findTarget, savedAgents, updateAgent } from '../projects/agents'
import { isWithheld } from './folders'

function moveFolder(from: string, to: string) {
  if (!lstatSync(from).isDirectory()) return false
  const result = Bun.spawnSync(['mv', '-nT', '--', from, to])
  return result.success && !lstatSync(from, { throwIfNoEntry: false })
}

export function nameOutputFolder(dir: string, id: string, name: string) {
  if (!/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,63}$/.test(name) || isWithheld(name)) return false
  try {
    const target = findTarget(dir, id)
    const agent = savedAgents(dir).find((item) => item.id === id)
    const isolation = agent?.isolation
    if (!target?.isolation || !isolation?.agentCreatesFolder) return false
    const view = target.isolation.dir + '/view/'
    const root = target.cwd + '/'
    const old = isolation.folder
    if (!moveFolder(view + old, view + name)) return false
    let moved = false
    let saved = false
    try {
      moved = moveFolder(root + old, root + name)
      if (!moved) return false
      saved = updateAgent(dir, id, {
        name,
        isolation: { ...isolation, folder: name, agentCreatesFolder: undefined },
      })
      return saved
    } finally {
      if (!saved) {
        if (moved) moveFolder(root + name, root + old)
        moveFolder(view + name, view + old)
      }
    }
  } catch (error) {
    console.error('nameOutputFolder', id, error)
    return false
  }
}
