import { coreStatus } from './core-store'

export function CoreStatus() {
  return <small>herdr-core {coreStatus.value}</small>
}
