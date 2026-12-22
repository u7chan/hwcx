import { useId, useRef, useState } from 'hono/jsx'
import { formatDateTime } from './clock'
import { DiffPreview, type FileJump } from './diff-preview'
import { FilePath } from './file-path'
import {
  previewBesideChat,
  type CommitFileStats,
  type CommitPreviewState,
} from './file-preview-store'
import { InfoHint } from './info-hint'
import { LineCounts } from './line-counts'
import { Notice } from './notice'
import { ChangedLineCounts, PreviewLoading, SplitToggle } from './preview-parts'
import { StrokeIcon } from './stroke-icon'

export function CommitTitle({ commit }: { commit: CommitPreviewState }) {
  return (
    <strong class="preview-title commit-title">
      <InfoHint
        copyValues={commit.fullHash ? [commit.fullHash] : undefined}
        details={() => (
          <span class="commit-details">
            <span>{commit.subject}</span>
            {commit.committedAtMs !== undefined && (
              <small>
                <span>{commit.author}</span>
                <span>{formatDateTime(commit.committedAtMs)}</span>
              </small>
            )}
          </span>
        )}
      >
        {() => (
          <>
            <code>{commit.hash}</code>
            <span class="commit-subject">{commit.subject}</span>
          </>
        )}
      </InfoHint>
    </strong>
  )
}

const fileChangeLabels = { A: '追加', D: '削除' }

function placeBelow(menu: HTMLElement, trigger: HTMLElement) {
  const { left, bottom } = trigger.getBoundingClientRect()
  menu.style.top = bottom + 'px'
  menu.style.left = left + 'px'
  menu.style.maxHeight = innerHeight - bottom - 12 + 'px'
}

function CommitFileMenu({
  files,
  choose,
}: {
  files: CommitFileStats[]
  choose: (file: number) => void
}) {
  const id = useId()
  const menu = useRef<HTMLDivElement>(null)
  return (
    <>
      <button
        type="button"
        class="commit-files"
        popovertarget={id}
        onClick={(event) => placeBelow(menu.current!, event.currentTarget as HTMLElement)}
      >
        {files.length}ファイル
        <StrokeIcon path="m6 9 6 6 6-6" size={16} />
      </button>
      <div id={id} class="agent-menu commit-file-menu" popover="auto" ref={menu}>
        {files.map(({ path, change, added, removed }, index) => (
          <button
            type="button"
            key={path}
            onClick={() => {
              menu.current?.hidePopover()
              choose(index)
            }}
          >
            <FilePath path={path} />
            {(change === 'A' || change === 'D') && (
              <span class="menu-note">{fileChangeLabels[change]}</span>
            )}
            <LineCounts added={added} removed={removed} />
          </button>
        ))}
      </div>
    </>
  )
}

export function CommitBody({ commit, split }: { commit: CommitPreviewState; split: boolean }) {
  const [jump, setJump] = useState<FileJump | null>(null)
  if (commit.error) return <Notice icon="failed" text={commit.error} />
  if (!commit.lines || !commit.files) return <PreviewLoading />
  if (!commit.lines.length) return <Notice icon="unchanged" text="表示できる差分はありません" />
  return (
    <>
      <div class="preview-bar">
        <CommitFileMenu files={commit.files} choose={(file) => setJump({ file })} />
        <ChangedLineCounts lines={commit.lines} />
        {previewBesideChat.value && <SplitToggle />}
      </div>
      <DiffPreview key={String(split)} lines={commit.lines} split={split} jump={jump} />
    </>
  )
}
