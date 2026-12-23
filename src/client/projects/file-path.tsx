import { MiddleEllipsis } from './middle-ellipsis'

export function FilePath({ path, tailLength = 10 }: { path: string; tailLength?: number }) {
  return (
    <MiddleEllipsis
      class="file-path"
      head={path.slice(0, -tailLength)}
      tail={path.slice(-tailLength)}
    />
  )
}
