import { FileIcon, FolderIcon } from './file-icon'

function lastNames(path: string, count: number) {
  const names = path.replace(/\/$/, '').split('/').slice(-count)
  return names.join('/') + (path.endsWith('/') ? '/' : '')
}

export function ReferenceChip({ path, among }: { path: string; among: string[] }) {
  const name = lastNames(path, 1)
  const ambiguous = among.some((other) => other !== path && lastNames(other, 1) === name)
  return (
    <span class="file-chip" title={path}>
      {path.endsWith('/') ? <FolderIcon open={false} /> : <FileIcon name={name} />}
      <span>{ambiguous ? lastNames(path, 2) : name}</span>
    </span>
  )
}
