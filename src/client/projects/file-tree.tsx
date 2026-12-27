import { type Child, useEffect, useLayoutEffect, useRef, useState } from 'hono/jsx'
import type { FolderLink, WorkspaceFile } from '../../server/conversation/workspace-tree'
import { FileIcon, FolderIcon, FolderLinkIcon } from './file-icon'
import { FilePath } from './file-path'
import { filePreview, fileUrl, filePreviewKind, type PreviewFile } from './file-preview-store'
import { FolderContent } from './folder-content'
import { LineCounts } from './line-counts'
import { Notice } from './notice'
import { placeMenu } from './options-menu'
import { DownloadLink, PathActions } from './path-actions'
import { setDraggedReference } from './references-store'
import {
  type Folder,
  type IgnoredFolderState,
  type TreeFile,
  changedFiles,
  changedFilesIn,
  changedTree,
  canCreateEnvFile,
  editsEnvFile,
  fileListError,
  fileSearch,
  fileTree,
  foundFiles,
  ignoredFolders,
  isChangedFolderOpen,
  isOutOfReach,
  isPresent,
  linkedFolderPath,
  linkProblemText,
  loadIgnoredFolder,
  loadWorkspaceFiles,
  openFolders,
  rememberedListScroll,
  rememberListScroll,
  visibleRevealedRow,
  revealRow,
  searchWords,
  showsReach,
  setChangedFolderOpen,
  setFileSearch,
  splitPath,
  toggleFolder,
  withheldText,
} from './file-tree-store'
import { Spinner } from './status-icon'
import { StrokeIcon, eyeOffIconPath, infoIconPath, lockIconPath, plusIconPath } from './stroke-icon'
import './file-tree.css'

type RowLook = 'tree' | 'found' | 'changed'

type OpenFile = (file: PreviewFile, showsDiff: boolean) => void

const maxFoundRows = 100

function RowLine({
  path,
  downloadable,
  children,
}: {
  path: string
  downloadable: boolean
  children: Child
}) {
  const outOfReach = isOutOfReach(path)
  return (
    <div
      class="row-line"
      data-path={path}
      data-downloadable={String(downloadable)}
      data-out-of-reach={outOfReach ? 'true' : undefined}
    >
      {children}
      {outOfReach && <StrokeIcon path={eyeOffIconPath} size={16} />}
      <button type="button" class="row-menu">
        ⋯
      </button>
    </div>
  )
}

function ChangeMark({ change }: Pick<WorkspaceFile, 'change'>) {
  if (!change) return null
  return (
    <span class="file-change" data-change={change}>
      {change}
    </span>
  )
}

function FolderLinkRow({
  file,
  link,
  depth,
  look,
}: {
  file: WorkspaceFile
  link: FolderLink
  depth: number
  look: RowLook
}) {
  const target = linkedFolderPath(link)
  const expanded = !target && openFolders.value.has(file.path)
  return (
    <div style={{ '--depth': String(depth) }}>
      <RowLine path={file.path} downloadable={false}>
        <button
          type="button"
          class="tree-row"
          aria-expanded={target ? undefined : expanded ? 'true' : 'false'}
          onClick={() => (target ? revealRow(target + '/') : toggleFolder(file.path))}
        >
          {!target && <StrokeIcon path="m9 6 6 6-6 6" size={18} strokeWidth={2} />}
          <FolderLinkIcon />
          <span class="file-name">
            {look === 'found' ? (
              <Highlighted text={file.path} />
            ) : (
              <FilePath path={splitPath(file.path).name} />
            )}
          </span>
          <ChangeMark change={file.change} />
        </button>
      </RowLine>
      <FolderContent open={expanded}>
        <p class="withheld-reason">
          <StrokeIcon path={infoIconPath} size={18} />
          {linkProblemText(link)}
        </p>
      </FolderContent>
    </div>
  )
}

function FileRow({
  file,
  depth = 0,
  open,
  look = 'tree',
}: {
  file: WorkspaceFile
  depth?: number
  open: OpenFile
  look?: RowLook
}) {
  const showsLinkDiff = look === 'changed' && file.change === 'M'
  if (file.link && !showsLinkDiff)
    return <FolderLinkRow file={file} link={file.link} depth={depth} look={look} />
  const found = look === 'found'
  const { folder, name } = splitPath(file.path)
  const row = {
    class: found ? 'found-row' : 'tree-row',
    style: { '--depth': String(depth) },
    'data-dimmed': (file.ignored || file.withheld) && !editsEnvFile(file) ? 'true' : undefined,
    'aria-current':
      (filePreview.value?.path ?? visibleRevealedRow.value?.path) === file.path
        ? 'true'
        : undefined,
  }
  const content = (
    <>
      <FileIcon name={name} />
      <span class="name-and-counts">
        <span class="file-name">
          {found ? <Highlighted text={name} /> : <FilePath path={name} />}
          {found && folder && (
            <small>
              <Highlighted text={folder} />
            </small>
          )}
        </span>
        {look === 'changed' && file.change !== 'A' && !file.withheld && (
          <LineCounts added={file.added ?? 0} removed={file.removed ?? 0} />
        )}
      </span>
      <ChangeMark change={file.change} />
    </>
  )
  const view = filePreviewKind(file.path)
  if (view === 'pdf' && file.change !== 'D' && !file.withheld)
    return (
      <RowLine path={file.path} downloadable={isPresent(file) && !file.withheld}>
        <a {...row} href={fileUrl(file.path)} target="_blank" rel="noreferrer" draggable={false}>
          {content}
        </a>
      </RowLine>
    )
  return (
    <RowLine path={file.path} downloadable={isPresent(file) && !file.withheld}>
      <button {...row} type="button" onClick={() => open({ ...file, view }, look === 'changed')}>
        {content}
      </button>
    </RowLine>
  )
}

function newEnvFile(path: string): PreviewFile {
  return { path, view: 'text', withheld: 'credential' }
}

function MissingEnvRow({ path, depth, open }: { path: string; depth: number; open: OpenFile }) {
  return (
    <div class="row-line">
      <button
        type="button"
        class="tree-row missing-env"
        style={{ '--depth': String(depth) }}
        aria-current={filePreview.value?.path === path ? 'true' : undefined}
        onClick={() => open(newEnvFile(path), false)}
      >
        <StrokeIcon path={plusIconPath} size={18} strokeWidth={2} />
        <span class="file-name">.env を作成</span>
      </button>
    </div>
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

function FolderBranch({
  folder,
  depth,
  expanded,
  downloadable,
  toggle,
  mark,
  children,
}: {
  folder: Folder
  depth: number
  expanded: boolean
  downloadable: boolean
  toggle: () => void
  mark: Child
  children: Child
}) {
  return (
    <div>
      <RowLine path={folder.path + '/'} downloadable={downloadable}>
        <button
          type="button"
          class="tree-row"
          style={{ '--depth': String(depth) }}
          data-dimmed={folder.ignored ? 'true' : undefined}
          aria-expanded={expanded ? 'true' : 'false'}
          onClick={toggle}
        >
          <StrokeIcon path="m9 6 6 6-6 6" size={18} strokeWidth={2} />
          <FolderIcon open={expanded} />
          <span class="file-name">
            <FilePath path={folder.name} />
          </span>
          {mark}
        </button>
      </RowLine>
      <FolderContent open={expanded}>{children}</FolderContent>
    </div>
  )
}

function IgnoredFolderBody({
  folder,
  state,
  depth,
  open,
}: {
  folder: Folder
  state: IgnoredFolderState | undefined
  depth: number
  open: OpenFile
}) {
  if (!state || state.status === 'loading')
    return (
      <p class="withheld-reason" style={{ '--depth': String(depth) }}>
        <Spinner size={16} />
        読み込み中
      </p>
    )
  if (state.status === 'error')
    return (
      <p class="withheld-reason" style={{ '--depth': String(depth) }}>
        <span>{state.error}</span>
        <button
          type="button"
          class="folder-retry"
          onClick={() => void loadIgnoredFolder(folder.path)}
        >
          再試行
        </button>
      </p>
    )
  if (!folder.folders.length && !folder.files.length)
    return (
      <p class="withheld-reason" style={{ '--depth': String(depth) }}>
        ファイルはありません
      </p>
    )
  return <Rows {...folder} depth={depth + 1} open={open} />
}

function FolderRows({ folder, depth, open }: { folder: Folder; depth: number; open: OpenFile }) {
  const expanded = openFolders.value.has(folder.path)
  const ignoredState = folder.ignored ? ignoredFolders.value.get(folder.path) : undefined
  const emptyIgnored =
    ignoredState?.status === 'ready' && !folder.folders.length && !folder.files.length
  return (
    <FolderBranch
      folder={folder}
      depth={depth}
      expanded={expanded}
      downloadable={!emptyIgnored}
      toggle={() => toggleFolder(folder.path, folder.ignored)}
      mark={folder.changed && <span class="folder-change" />}
    >
      {folder.ignored ? (
        <IgnoredFolderBody folder={folder} state={ignoredState} depth={depth} open={open} />
      ) : (
        <Rows {...folder} depth={depth + 1} open={open} />
      )}
    </FolderBranch>
  )
}

function WithheldFolder({
  folder,
  depth,
  expanded,
  toggle,
}: {
  folder: WorkspaceFile
  depth: number
  expanded: boolean
  toggle: () => void
}) {
  return (
    <div style={{ '--depth': String(depth) }}>
      <RowLine path={folder.path + '/'} downloadable={false}>
        <button
          type="button"
          class="tree-row"
          data-dimmed="true"
          aria-expanded={expanded ? 'true' : 'false'}
          onClick={toggle}
        >
          <StrokeIcon path="m9 6 6 6-6 6" size={18} strokeWidth={2} />
          <FolderIcon open={expanded} />
          <span class="file-name">
            <FilePath path={splitPath(folder.path).name} />
          </span>
          <ChangeMark change={folder.change} />
        </button>
      </RowLine>
      <FolderContent open={expanded}>
        <p class="withheld-reason">
          <StrokeIcon path={lockIconPath} size={18} />
          {withheldText(folder)}
        </p>
      </FolderContent>
    </div>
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
          <WithheldFolder
            key={folder.path + '/'}
            folder={folder.withheld}
            depth={depth}
            expanded={openFolders.value.has(folder.path)}
            toggle={() => toggleFolder(folder.path)}
          />
        ) : (
          <FolderRows key={folder.path + '/'} folder={folder} depth={depth} open={open} />
        ),
      )}
      {files.map((file: TreeFile) =>
        file.missing ? (
          <MissingEnvRow key={file.path + '+'} path={file.path} depth={depth} open={open} />
        ) : (
          <FileRow key={file.path} file={file} depth={depth} open={open} />
        ),
      )}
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

function ChangedFolderRows({
  folder,
  depth,
  open,
}: {
  folder: Folder
  depth: number
  open: OpenFile
}) {
  const expanded = isChangedFolderOpen(folder)
  const toggle = () => setChangedFolderOpen(folder.path, !expanded)
  if (folder.withheld)
    return (
      <WithheldFolder folder={folder.withheld} depth={depth} expanded={expanded} toggle={toggle} />
    )
  const files = changedFilesIn(folder)
  return (
    <FolderBranch
      folder={folder}
      depth={depth}
      expanded={expanded}
      downloadable={files.some((file) => isPresent(file) && !file.withheld)}
      toggle={toggle}
      mark={!expanded && <span class="file-count">{files.length.toLocaleString()}</span>}
    >
      <ChangedTreeRows {...folder} depth={depth + 1} open={open} />
    </FolderBranch>
  )
}

function ChangedTreeRows({
  folders,
  files,
  depth,
  open,
}: Pick<Folder, 'folders' | 'files'> & { depth: number; open: OpenFile }) {
  return (
    <>
      {folders.map((folder) => (
        <ChangedFolderRows key={folder.path + '/'} folder={folder} depth={depth} open={open} />
      ))}
      {files.map((file) => (
        <FileRow key={file.path} file={file} depth={depth} open={open} look="changed" />
      ))}
    </>
  )
}

function ChangedRows({ open }: { open: OpenFile }) {
  if (!changedFiles.value.length) return null
  return (
    <div class="changed-rows">
      <h3 class="rows-heading">
        変更したファイル
        <span class="file-count">{changedFiles.value.length.toLocaleString()}</span>
      </h3>
      <ChangedTreeRows {...changedTree.value} depth={0} open={open} />
      <h3 class="rows-heading">すべてのファイル</h3>
    </div>
  )
}

function FileRows({ open }: { open: OpenFile }) {
  const tree = fileTree.value
  if (!tree && !fileListError.value)
    return (
      <p class="preview-notice">
        <Spinner size={24} />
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

function pathOf(target: EventTarget | null) {
  return (target as Element).closest<HTMLElement>('[data-path]')?.dataset.path
}

function startDrag(event: DragEvent) {
  const line = (event.target as Element).closest<HTMLElement>('.row-line')
  const path = pathOf(event.target)
  if (!line || !path || !event.dataTransfer) return
  event.dataTransfer.setData('application/x-hwcx-path', path)
  event.dataTransfer.effectAllowed = 'copy'
  const label = document.createElement('div')
  label.className = 'file-chip dragged-chip'
  label.append(
    line.querySelector('.file-icon')!.cloneNode(true),
    splitPath(path.replace(/\/$/, '')).name,
  )
  document.body.append(label)
  event.dataTransfer.setDragImage(label, -8, -8)
  setTimeout(() => label.remove())
  setDraggedReference(path)
}

function useRowMenu() {
  const menu = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLElement | null>(null)
  const pressedWhileOpen = useRef(false)
  const [target, setTarget] = useState({ path: '', downloadable: false })
  return {
    menu,
    target,
    press(event: PointerEvent) {
      const button = (event.target as Element).closest('.row-menu')
      const open = !!menu.current?.matches(':popover-open')
      pressedWhileOpen.current = open && !!button && button === trigger.current
    },
    click(event: MouseEvent) {
      const button = (event.target as Element).closest<HTMLElement>('.row-menu')
      if (!button || !menu.current || pressedWhileOpen.current) return
      trigger.current = button
      button.dataset.open = 'true'
      const { path, downloadable } = button.parentElement!.dataset
      setTarget({ path: path!, downloadable: downloadable === 'true' })
      placeMenu(menu.current, button, 276)
      menu.current.showPopover()
    },
    close() {
      menu.current?.hidePopover()
    },
    toggled(event: ToggleEvent) {
      if (event.newState === 'closed') delete trigger.current?.dataset.open
    },
  }
}

async function showTreeRow(list: HTMLElement, path: string) {
  await new Promise(requestAnimationFrame)
  const openings = Array.from(list.querySelectorAll('.folder-content')).flatMap((content) =>
    content.getAnimations(),
  )
  await Promise.allSettled(openings.map(({ finished }) => finished))
  const line = Array.from(list.querySelectorAll<HTMLElement>('.row-line')).find(
    (row) => row.dataset.path === path && !row.closest('.changed-rows'),
  )
  if (!line) return
  line.scrollIntoView({ block: 'center' })
  if (!path.endsWith('/') || matchMedia('(prefers-reduced-motion: reduce)').matches) return
  line.animate([{ background: 'var(--color-active)' }, { background: 'transparent' }], {
    duration: 1200,
    easing: 'ease-in',
  })
}

export function FileTree({
  hidden,
  draggable,
  open,
  addToInput,
}: {
  hidden: boolean
  draggable: boolean
  open: OpenFile
  addToInput?: (path: string) => void
}) {
  const rowMenu = useRowMenu()
  const search = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (!hidden) list.current?.scrollTo(0, rememberedListScroll())
  }, [hidden])
  const { path: menuPath, downloadable } = rowMenu.target
  const envPathInFolder = menuPath + '.env'
  const newEnvPath =
    menuPath.endsWith('/') && downloadable && canCreateEnvFile(envPathInFolder)
      ? envPathInFolder
      : ''
  const previewPath = filePreview.value?.path
  useEffect(() => {
    list.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [previewPath])
  const revealed = visibleRevealedRow.value
  useEffect(() => {
    if (!hidden && revealed && list.current) void showTreeRow(list.current, revealed.path)
  }, [hidden, revealed])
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
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => searchFor('')}
          >
            <StrokeIcon path="M6 6l12 12M18 6 6 18" size={18} />
          </button>
        )}
      </form>
      {showsReach.value && (
        <p class="reach-note">
          <StrokeIcon path={eyeOffIconPath} size={16} />
          <span>
            このエージェントからは見えません。読み取り専用のファイルは、作成時点の内容が見えています
          </span>
        </p>
      )}
      <div
        class="file-rows"
        ref={list}
        onScroll={() => rememberListScroll(list.current?.scrollTop ?? 0)}
        onTouchMove={() => search.current?.blur()}
        onPointerDown={(event: PointerEvent) => {
          rowMenu.press(event)
          const line = (event.target as Element).closest<HTMLElement>('.row-line')
          if (line)
            line.draggable =
              event.pointerType === 'mouse' && draggable && !isOutOfReach(line.dataset.path ?? '')
        }}
        onClick={rowMenu.click}
        onDragStart={startDrag}
        onDragEnd={() => setDraggedReference(null)}
      >
        <FileRows open={open} />
      </div>
      <div class="agent-menu" popover="auto" ref={rowMenu.menu} onToggle={rowMenu.toggled}>
        <PathActions path={rowMenu.target.path} addToInput={addToInput} close={rowMenu.close} />
        {newEnvPath && (
          <button
            type="button"
            onClick={() => {
              rowMenu.close()
              open(newEnvFile(newEnvPath), false)
            }}
          >
            <StrokeIcon path={plusIconPath} />
            .env を作成
          </button>
        )}
        {rowMenu.target.downloadable && (
          <DownloadLink path={rowMenu.target.path} close={rowMenu.close} />
        )}
      </div>
    </div>
  )
}
