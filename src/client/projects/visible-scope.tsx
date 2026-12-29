import type { GivenTools, ShownFolder } from '../../shared/isolation'
import './visible-scope.css'

const maxListed = 6

function shownLabel({ path, directOnly, file }: ShownFolder) {
  if (file) return path
  if (!directOnly) return path + '/'
  return path ? `${path}/ 直下のファイル` : 'ルート直下のファイル'
}

export function VisibleScope({
  folder,
  shown,
  tools = [],
  browserDisabled,
}: {
  folder: string
  shown: ShownFolder[]
  tools?: GivenTools[]
  browserDisabled?: boolean
}) {
  return (
    <div class="visible-scope">
      <span>アクセス可能なパス</span>
      <ul>
        <li data-editable="true">
          <span>{folder ? folder + '/' : 'ルート直下に1つ（自動命名）'}</span>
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
      {browserDisabled && <small>ブラウザーは使えません</small>}
      {!!tools.length && (
        <>
          <span>利用可能なツール</span>
          <ul>
            {tools.flatMap(({ server, tools: names, descriptions = {} }) =>
              names.map((name) => (
                <li key={server + ' ' + name} class="scope-tool">
                  <span>{name}</span>
                  <small>{server}</small>
                  {Object.hasOwn(descriptions, name) && <p>{descriptions[name]}</p>}
                </li>
              )),
            )}
          </ul>
        </>
      )}
    </div>
  )
}
