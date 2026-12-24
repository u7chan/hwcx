import { FileIcon, FolderIcon } from './file-icon'
import { InfoHint } from './info-hint'
import './reference-chip.css'

function lastNames(path: string, count: number) {
  const names = path.replace(/\/$/, '').split('/').slice(-count)
  return names.join('/') + (path.endsWith('/') ? '/' : '')
}

export function referenceName(path: string, among: string[]) {
  const others = among.filter((other) => other !== path)
  const depth = path.split('/').length
  let count = 1
  while (
    count < depth &&
    others.some((other) => lastNames(other, count) === lastNames(path, count))
  )
    count++
  return lastNames(path, count)
}

export function ReferenceIcon({ path }: { path: string }) {
  return path.endsWith('/') ? <FolderIcon open={false} /> : <FileIcon name={lastNames(path, 1)} />
}

export function ReferenceChip({ path, among }: { path: string; among: string[] }) {
  return (
    <InfoHint copyValues={[path]}>
      {() => (
        <span class="file-chip">
          <ReferenceIcon path={path} />
          <span>{referenceName(path, among)}</span>
        </span>
      )}
    </InfoHint>
  )
}
