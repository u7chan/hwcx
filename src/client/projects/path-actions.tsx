import { useState } from 'hono/jsx'
import { copyText } from './copy-button'
import { fileUrl, folderZipUrl } from './file-preview-store'
import { viewedWorkspacePath } from './projects-store'
import { StrokeIcon, checkIconPath, downloadIconPath } from './stroke-icon'

const copiedNoticeMs = 900

function CopyPathItem({ label, path, close }: { label: string; path: string; close: () => void }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      onClick={async (event) => {
        if (!(await copyText(path, event.currentTarget as HTMLButtonElement))) return
        setCopied(true)
        setTimeout(() => {
          setCopied(false)
          close()
        }, copiedNoticeMs)
      }}
    >
      <StrokeIcon
        path={
          copied
            ? checkIconPath
            : 'M9 9h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2Z M15 5V4a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h1'
        }
      />
      {copied ? 'コピーしました' : label}
    </button>
  )
}

export function PathActions({
  path,
  addToInput,
  close,
}: {
  path: string
  addToInput?: (path: string) => void
  close: () => void
}) {
  const absolutePath = path.startsWith('/') ? path : `${viewedWorkspacePath()}/${path}`
  return (
    <>
      {addToInput && (
        <button
          type="button"
          onClick={() => {
            close()
            addToInput(path)
          }}
        >
          <StrokeIcon path="M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v2 M3 12h11m-4-4 4 4-4 4" />
          入力欄に追加
        </button>
      )}
      {path !== absolutePath && <CopyPathItem label="相対パスをコピー" path={path} close={close} />}
      <CopyPathItem label="絶対パスをコピー" path={absolutePath} close={close} />
    </>
  )
}

export function DownloadLink({ path, close }: { path: string; close: () => void }) {
  const folder = path.endsWith('/')
  return (
    <a href={folder ? folderZipUrl(path) : fileUrl(path)} download onClick={close}>
      <StrokeIcon path={downloadIconPath} />
      {folder ? 'Zip でダウンロード' : 'ダウンロード'}
    </a>
  )
}
