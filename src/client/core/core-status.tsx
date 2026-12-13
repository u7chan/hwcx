import { coreStatus } from './core-store'

export function CoreStatus() {
  return (
    <p>
      <small>herdr-core · {coreStatus.value}</small>
    </p>
  )
}
