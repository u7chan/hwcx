import { MiddleEllipsis } from './middle-ellipsis'

const tailLength = 10

export function FilePath({ path }: { path: string }) {
  const characters = Array.from(path)
  return (
    <MiddleEllipsis
      class="file-path"
      head={characters.slice(0, -tailLength).join('')}
      tail={characters.slice(-tailLength).join('')}
    />
  )
}
