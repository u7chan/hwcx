import { showMessage } from '../dialog-store'
import { useState } from 'hono/jsx'
import { CopyIcon, copyText } from './copy-button'
import { fileUrl, folderZipUrl } from './file-preview-store'
import { addFavoritePath, removeFavoritePaths } from './favorite-paths-store'
import { isOutOfReach } from './file-tree-store'
import { viewedProject, viewedWorkspacePath } from './projects-store'
import { StrokeIcon, downloadIconPath, eyeOffIconPath, favoriteIconPath } from './stroke-icon'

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
      <CopyIcon copied={copied} />
      {copied ? 'コピーしました' : label}
    </button>
  )
}

function FavoriteItem({ path, close }: { path: string; close: () => void }) {
  const project = viewedProject()
  if (!project) return null
  const added = project.favoritePaths.some((item) => item.path === path)
  return (
    <button
      type="button"
      onClick={async () => {
        close()
        const error = await (added
          ? removeFavoritePaths(project.id, [path])
          : addFavoritePath(project.id, path))
        if (error) showMessage(error)
      }}
    >
      <StrokeIcon path={favoriteIconPath} />
      {added ? 'お気に入りのパスから外す' : 'お気に入りのパスに追加'}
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
  const outOfReach = isOutOfReach(path)
  const absolutePath = path.startsWith('/') ? path : `${viewedWorkspacePath()}/${path}`
  return (
    <>
      {addToInput && (
        <button
          type="button"
          disabled={outOfReach}
          onClick={() => {
            close()
            addToInput(path)
          }}
        >
          <StrokeIcon path="M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v2 M3 12h11m-4-4 4 4-4 4" />
          入力欄に追加
          {outOfReach && (
            <span class="menu-note">
              <StrokeIcon path={eyeOffIconPath} size={18} />
            </span>
          )}
        </button>
      )}
      {path !== absolutePath && <FavoriteItem path={path} close={close} />}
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
