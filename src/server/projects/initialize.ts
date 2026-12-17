import { homedir } from 'node:os'
import { homeDirectory, isInitializable } from './directories'
import { gitSync } from './repositories'
import { registerProject } from './registry'

export function initializeProject(dir: string, input: string, home = homedir()) {
  const folder = homeDirectory(input, home)
  if (!folder || !isInitializable(folder.path, folder.root))
    return 'ホーム直下や既存リポジトリの中では初期化できません'
  if (!gitSync(folder.path, 'init', '--quiet').success)
    return 'Git を初期化できませんでした。フォルダーの権限を確認してください'
  if (registerProject(dir, folder.path) !== 'created')
    return '初期化しましたが登録できませんでした。フォルダーの一覧から確認してください'
  return ''
}
