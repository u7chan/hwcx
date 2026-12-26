import type { ShownFolder } from '../../shared/isolation'
import './visible-scope.css'

const maxListed = 6

function shownLabel({ path, directOnly }: ShownFolder) {
  if (!directOnly) return path + '/'
  return path ? `${path}/ 直下のファイル` : 'ルート直下のファイル'
}

export function VisibleScope({ folder, shown }: { folder: string; shown: ShownFolder[] }) {
  return (
    <div class="visible-scope">
      <span>エージェントから見えるもの</span>
      <ul>
        <li data-editable="true">
          <span>{folder}/</span>
          <small>編集できる</small>
        </li>
        {shown.slice(0, maxListed).map((item) => (
          <li key={item.path + String(item.directOnly)}>
            <span>{shownLabel(item)}</span>
            <small>読むだけ</small>
          </li>
        ))}
        {shown.length > maxListed && <li>ほか {shown.length - maxListed} か所</li>}
      </ul>
      <small>ほかのフォルダーは、名前も中身も見えません</small>
    </div>
  )
}
