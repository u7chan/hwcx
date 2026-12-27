import { type Child, useState } from 'hono/jsx'
import type { LinkedFile } from '../../server/conversation/linked-files'
import { FilePath } from './file-path'
import {
  agentFileUrl,
  filePreviewKind,
  openAgentFilePreview,
  openMessageFile,
} from './file-preview-store'
import { markdownTarget } from './markdown-link'
import { selectedWorktreePath } from './projects-store'
import { StrokeIcon, downloadIconPath, fileIconPath } from './stroke-icon'

const pageIconPath =
  'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z M3 9h18 M6.5 6.5h.01 M9.5 6.5h.01'

function AudioPlayer({ path }: { path: string }) {
  const [url] = useState(() => agentFileUrl(path))
  return (
    <div class="message-audio">
      <FilePath path={path} />
      <audio src={url} controls preload="metadata" />
    </div>
  )
}

export function FileLinks({ links }: { links: LinkedFile[] }) {
  return (
    <div class="message-links">
      {links.map((link) =>
        link.view === 'audio' ? (
          <AudioPlayer key={link.path} path={link.path} />
        ) : link.view === 'pdf' ? (
          <a
            key={link.path}
            class="file-chip"
            href={agentFileUrl(link.path)}
            target="_blank"
            rel="noreferrer"
          >
            <StrokeIcon path={fileIconPath} size={18} />
            <FilePath path={link.path} />
            <span class="link-action">を開く</span>
          </a>
        ) : link.view === 'download' ? (
          <a key={link.path} class="file-chip" href={agentFileUrl(link.path)} download>
            <StrokeIcon path={downloadIconPath} size={18} />
            <FilePath path={link.path} />
            <span class="link-action">をダウンロード</span>
          </a>
        ) : (
          <button
            key={link.path}
            type="button"
            class="file-chip"
            aria-haspopup="dialog"
            onClick={() => void openAgentFilePreview(link)}
          >
            <StrokeIcon path={link.view === 'page' ? pageIconPath : fileIconPath} size={18} />
            <FilePath path={link.path} />
            <span class="link-action">を開く</span>
          </button>
        ),
      )}
    </div>
  )
}

export function messageFileLink(href: string, label: Child) {
  const target = markdownTarget('', href, selectedWorktreePath.value)
  if (!target?.path) return
  const view = filePreviewKind(target.path)
  if (view === 'pdf')
    return (
      <a href={agentFileUrl(target.path)} target="_blank" rel="noreferrer">
        {label}
      </a>
    )
  return (
    <button
      type="button"
      class="markdown-link"
      onClick={() => openMessageFile({ ...target, view })}
    >
      {label}
    </button>
  )
}
