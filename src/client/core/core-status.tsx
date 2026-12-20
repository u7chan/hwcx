import { coreStatus } from './core-store'
import { pageRevision } from './revision-store'

export function CoreStatus() {
  return (
    <small class="core-status">
      <span>herdr-core {coreStatus.value}</span>
      <span>HWCX {pageRevision}</span>
    </small>
  )
}
