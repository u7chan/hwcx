import { FileIcon, FolderIcon } from './file-icon'
import { InfoHint } from './info-hint'
import './reference-chip.css'

function lastNames(path: string, count: number) {
  const names = path.replace(/\/$/, '').split('/').slice(-count)
  return names.join('/') + (path.endsWith('/') ? '/' : '')
}

export function referenceName(path: string, among: string[]) {
  const name = lastNames(path, 1)
  const ambiguous = among.some((other) => other !== path && lastNames(other, 1) === name)
  return ambiguous ? lastNames(path, 2) : name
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
