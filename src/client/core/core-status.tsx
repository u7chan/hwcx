import { coreStatus } from './core-store'

export function CoreStatus() {
  return <small class="core-status">herdr-core {coreStatus.value}</small>
}
