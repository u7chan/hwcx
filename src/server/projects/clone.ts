import { lstatSync } from 'node:fs'
import { join } from 'node:path'
import { homeDirectory } from './directories'
import { registeredPaths, registerProject } from './registry'

export function remoteName(url: string) {
  const match =
    /^(?:https:\/\/[\w][\w.-]*(?::\d+)?\/|ssh:\/\/(?:[\w][\w.-]*@)?[\w][\w.-]*(?::\d+)?\/|[\w][\w.-]*@[\w][\w.-]*:)([\w./-]+)$/.exec(
      url,
    )
  const parts = match?.[1]?.split('/')
  if (!parts || parts.some((part) => !part || part === '.' || part === '..')) return
  const name = parts.at(-1)?.replace(/\.git$/, '')
  if (name && !name.startsWith('.')) return name
}

async function git(args: string[], cwd: string, timeout: number) {
  const proc = Bun.spawn(['git', ...args], {
    cwd,
    stdin: 'ignore',
    stdout: 'ignore',
    stderr: 'ignore',
    env: {
      ...process.env,
      GIT_ALLOW_PROTOCOL: 'https:ssh',
      GIT_TERMINAL_PROMPT: '0',
      GIT_SSH_COMMAND: 'ssh -o BatchMode=yes -o ConnectTimeout=10',
    },
    timeout,
  })
  return (await proc.exited) === 0
}

export async function cloneProject(dir: string, url: string, parent: string) {
  const name = remoteName(url)
  if (!name) return 'HTTPS または SSH のリポジトリ URL を入力してください'
  const folder = homeDirectory(parent)
  if (!folder) return 'クローン先を選び直してください'
  const target = join(folder.path, name)
  const taken = () =>
    lstatSync(target, { throwIfNoEntry: false }) || registeredPaths(dir).includes(target)
  if (taken()) return '同名のフォルダーまたは登録済みのパスがあります'
  if (!(await git(['ls-remote', '--', url, 'HEAD'], folder.path, 15000)))
    return '接続できません。URL とサーバーのアクセス権を確認してください'
  if (taken()) return 'クローン先がすでに存在します'
  if (!(await git(['clone', '--quiet', '--', url, target], folder.path, 120000)))
    return 'クローンできませんでした。保存先を確認してください'
  if (registerProject(dir, target) !== 'created')
    return 'クローンしましたが登録できませんでした。ローカルから確認してください'
  return ''
}
