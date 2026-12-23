import { MiddleEllipsis } from './middle-ellipsis'

export function FilePath({ path, tailLength = 10 }: { path: string; tailLength?: number }) {
  const characters = Array.from(path)
  return (
    <MiddleEllipsis
      class="file-path"
      head={characters.slice(0, -tailLength).join('')}
      tail={characters.slice(-tailLength).join('')}
    />
  )
}
