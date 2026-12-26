import type { ShownFolder, UsableTools } from '../../shared/isolation'
import './visible-scope.css'

const maxListed = 6

function shownLabel({ path, directOnly }: ShownFolder) {
  if (!directOnly) return path + '/'
  return path ? `${path}/ 直下のファイル` : 'ルート直下のファイル'
}

export function VisibleScope({
  folder,
  shown,
  tools = [],
}: {
  folder: string
  shown: ShownFolder[]
  tools?: UsableTools[]
}) {
  return (
    <div class="visible-scope">
      <span>アクセス可能なパス</span>
      <ul>
        <li data-editable="true">
          <span>{folder}/</span>
          <small>読み書き可</small>
        </li>
        {shown.slice(0, maxListed).map((item) => (
          <li key={item.path + String(item.directOnly)}>
            <span>{shownLabel(item)}</span>
            <small>読み取り専用</small>
          </li>
        ))}
        {shown.length > maxListed && <li>ほか {shown.length - maxListed} か所</li>}
      </ul>
      <small>ほかのフォルダーは、名前も内容も参照できません</small>
      {!!tools.length && (
        <>
          <span>利用可能なツール</span>
          <ul>
            {tools.flatMap(({ server, tools: names }) =>
              names.map((name) => (
                <li key={server + ' ' + name}>
                  <span>{name}</span>
                  <small>{server}</small>
                </li>
              )),
            )}
          </ul>
        </>
      )}
    </div>
  )
}
