import { permissionRequest } from './history-store'
import { StrokeIcon } from './stroke-icon'
import { toggleDetails } from './toggle-details'
import './permission-request.css'

const longCommandLines = 6

export function PermissionRequestDetail() {
  const request = permissionRequest.value
  if (!request) return null
  const { tool, target, description, deletions } = request
  const summarized = deletions.length > 0 && target.split('\n').length > longCommandLines
  return (
    <section class="permission-request">
      <p>{description ?? tool}</p>
      {summarized ? (
        <>
          <small>削除を含む行</small>
          <pre>{deletions.join('\n')}</pre>
          <details>
            <summary onClick={toggleDetails}>
              <StrokeIcon path="m9 6 6 6-6 6" size={14} strokeWidth={2.2} />
              コマンド全文
            </summary>
            <pre>{target}</pre>
          </details>
        </>
      ) : (
        <pre>{target}</pre>
      )}
    </section>
  )
}
