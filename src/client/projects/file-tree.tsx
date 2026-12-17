import { Fragment, useLayoutEffect, useRef } from 'hono/jsx'
import type { WorkspaceFile } from '../../server/conversation/workspace-tree'
import { FileIcon, FolderIcon } from './file-icon'
import { fileUrl, filePreviewKind, type PreviewFile } from './file-preview-store'
import { FolderContent } from './folder-content'
import { LineCounts } from './line-counts'
import { Notice } from './notice'
import {
  type Folder,
  changedFiles,
  changedFolders,
  fileListError,
  fileSearch,
  fileTree,
  foundFiles,
  loadWorkspaceFiles,
  openFolders,
  rememberedListScroll,
  rememberListScroll,
  searchWords,
  setChangedFolderOpen,
  setFileSearch,
  splitPath,
  toggleFolder,
} from './file-tree-store'
import { Spinner } from './status-icon'
import { StrokeIcon } from './stroke-icon'
import './file-tree.css'

type OpenFile = (file: PreviewFile, showsDiff: boolean) => void

const maxFoundRows = 100

function FileRow({
  file,
  depth = 0,
  open,
  look = 'tree',
}: {
  file: WorkspaceFile
  depth?: number
  open: OpenFile
  look?: 'tree' | 'found' | 'changed'
}) {
  const found = look === 'found'
  const { folder, name } = splitPath(file.path)
  const row = {
    class: found ? 'found-row' : 'tree-row',
    style: { '--depth': String(depth) },
    'data-withheld': file.withheld,
  }
  const content = (
    <>
      {file.folder ? <FolderIcon open={false} /> : <FileIcon name={name} />}
      <span class="file-name">
        <Highlighted text={name} />
        {found && folder && (
          <small>
            <Highlighted text={folder} />
          </small>
        )}
      </span>
      {look === 'changed' && file.change !== 'A' && !file.withheld && (
        <LineCounts added={file.added ?? 0} removed={file.removed ?? 0} />
      )}
      {file.change && (
        <span class="file-change" data-change={file.change}>
          {file.change}
        </span>
      )}
    </>
  )
  const view = filePreviewKind(file.path)
  if (view === 'pdf' && file.change !== 'D' && !file.withheld)
    return (
      <a {...row} href={fileUrl(file.path)} target="_blank" rel="noreferrer">
        {content}
      </a>
    )
  return (
    <button {...row} type="button" onClick={() => open({ ...file, view }, look === 'changed')}>
      {content}
    </button>
  )
}

function Highlighted({ text }: { text: string }) {
  const words = searchWords.value.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  if (!words.length) return <>{text}</>
  return (
    <>
      {text
        .split(new RegExp(`(${words.join('|')})`, 'gi'))
        .map((part, i) => (i % 2 ? <mark>{part}</mark> : part))}
    </>
  )
}

function FolderRows({ folder, depth, open }: { folder: Folder; depth: number; open: OpenFile }) {
  const expanded = openFolders.value.has(folder.path)
  return (
    <>
      <button
        type="button"
        class="tree-row"
        style={{ '--depth': String(depth) }}
        aria-expanded={expanded ? 'true' : 'false'}
        onClick={() => toggleFolder(folder.path)}
      >
        <StrokeIcon path="m9 6 6 6-6 6" size={18} strokeWidth={2} />
        <FolderIcon open={expanded} />
        <span class="file-name">{folder.name}</span>
        {folder.changed && <span class="folder-change" />}
      </button>
      <FolderContent open={expanded}>
        <Rows {...folder} depth={depth + 1} open={open} />
      </FolderContent>
    </>
  )
}

function Rows({
  folders,
  files,
  depth,
  open,
}: Pick<Folder, 'folders' | 'files'> & { depth: number; open: OpenFile }) {
  return (
    <>
      {folders.map((folder) =>
        folder.withheld ? (
          <FileRow key={folder.path + '/'} file={folder.withheld} depth={depth} open={open} />
        ) : (
          <FolderRows key={folder.path + '/'} folder={folder} depth={depth} open={open} />
        ),
      )}
      {files.map((file) => (
        <FileRow key={file.path} file={file} depth={depth} open={open} />
      ))}
    </>
  )
}

function FoundRows({ open }: { open: OpenFile }) {
  const found = foundFiles.value
  if (!found.length) return <Notice icon="notFound" text="見つかりません" />
  return (
    <>
      {found.slice(0, maxFoundRows).map((file) => (
        <FileRow key={file.path} file={file} open={open} look="found" />
      ))}
      {found.length > maxFoundRows && (
        <p class="preview-notice">
          ほかに{(found.length - maxFoundRows).toLocaleString()}件あります。言葉を足してください
        </p>
      )}
    </>
  )
}

function ChangedRows({ open }: { open: OpenFile }) {
  if (!changedFiles.value.length) return null
  return (
    <>
      <h3 class="rows-heading">
        変更したファイル
        <span>{changedFiles.value.length.toLocaleString()}</span>
      </h3>
      {changedFolders.value.map((folder) => (
        <Fragment key={folder.path}>
          {folder.path && (
            <button
              type="button"
              class="tree-row changed-folder"
              aria-expanded={folder.open ? 'true' : 'false'}
              onClick={() => setChangedFolderOpen(folder.path, !folder.open)}
            >
              <StrokeIcon path="m9 6 6 6-6 6" size={18} strokeWidth={2} />
              <FolderIcon open={folder.open} />
              <span class="file-name">{folder.path}</span>
              {!folder.open && <span>{folder.files.length.toLocaleString()}</span>}
            </button>
          )}
          <FolderContent open={folder.open || !folder.path}>
            {folder.files.map((file) => (
              <FileRow key={file.path} file={file} open={open} look="changed" />
            ))}
          </FolderContent>
        </Fragment>
      ))}
      <h3 class="rows-heading">すべてのファイル</h3>
    </>
  )
}

function FileRows({ open }: { open: OpenFile }) {
  const tree = fileTree.value
  if (!tree && !fileListError.value)
    return (
      <p class="preview-notice">
        <Spinner label="読み込み中" size={24} />
      </p>
    )
  return (
    <>
      {fileListError.value && (
        <Notice icon="failed" text={fileListError.value}>
          <button type="button" onClick={() => void loadWorkspaceFiles()}>
            再試行
          </button>
        </Notice>
      )}
      {tree &&
        (searchWords.value.length ? (
          <FoundRows open={open} />
        ) : tree.folders.length || tree.files.length || changedFiles.value.length ? (
          <>
            <ChangedRows open={open} />
            <Rows {...tree} depth={0} open={open} />
          </>
        ) : (
          <Notice icon="empty" text="ファイルはありません" />
        ))}
    </>
  )
}

export function FileTree({ hidden, open }: { hidden: boolean; open: OpenFile }) {
  const search = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (!hidden) list.current?.scrollTo(0, rememberedListScroll())
  }, [hidden])
  function searchFor(text: string) {
    setFileSearch(text)
    list.current?.scrollTo(0, 0)
  }
  return (
    <div class="file-tree" hidden={hidden}>
      <form
        class="file-search"
        onSubmit={(event) => {
          event.preventDefault()
          search.current?.blur()
        }}
      >
        <StrokeIcon path="M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14ZM20 20l-4-4" />
        <input
          ref={search}
          value={fileSearch.value}
          placeholder="ファイルを探す"
          enterkeyhint="search"
          autocapitalize="none"
          autocomplete="off"
          spellcheck={false}
          autofocus={matchMedia('(pointer: fine)').matches}
          onInput={(event) => searchFor((event.currentTarget as HTMLInputElement).value)}
        />
        {fileSearch.value && (
          <button
            type="button"
            title="消す"
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => searchFor('')}
          >
            <StrokeIcon path="M6 6l12 12M18 6 6 18" size={18} />
          </button>
        )}
      </form>
      <div
        class="file-rows"
        ref={list}
        onScroll={() => rememberListScroll(list.current?.scrollTop ?? 0)}
        onTouchMove={() => search.current?.blur()}
      >
        <FileRows open={open} />
      </div>
    </div>
  )
}
