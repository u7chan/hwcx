import './file-icon.css'

const fileIcons: [names: RegExp, glyph: string, tint: string][] = [
  [/\.[cm]?ts$/i, '\u{f06e6}', 'blue'],
  [/\.[jt]sx$/i, '\ue7ba', 'cyan'],
  [/\.[cm]?js$/i, '\ue781', 'yellow'],
  [/\.(?:css|scss|less)$/i, '\ue749', 'purple'],
  [/\.html?$/i, '\ue736', 'orange'],
  [/\.md$/i, '\u{f0354}', 'blue'],
  [/\.(?:json|jsonc|jsonl|webmanifest)$/i, '\ue60b', 'yellow'],
  [/\.(?:png|jpe?g|webp|gif|svg|ico|avif)$/i, '\uf1c5', 'green'],
  [/\.(?:wav|mp3|mpeg)$/i, '\uf1c7', 'purple'],
  [/\.(?:csv|tsv)$/i, '\ue64a', 'green'],
  [/\.xlsx?$/i, '\uf1c3', 'green'],
  [/\.docx?$/i, '\uf1c2', 'blue'],
  [/\.pptx?$/i, '\uf1c4', 'orange'],
  [/\.pdf$/i, '\uf1c1', 'red'],
  [/\.(?:zip|gz|tgz|tar|7z)$/i, '\uf1c6', 'yellow'],
  [/\.(?:sh|bash|zsh|fish|ps1|bat)$/i, '\uf489', 'green'],
  [/\.py$/i, '\ue73c', 'blue'],
  [/\.rs$/i, '\ue7a8', 'orange'],
  [/\.(?:go|rb|php|java|kt|swift|c|h|cc|cpp|hpp|cs|vue|svelte|sql|lua)$/i, '\uf1c9', 'cyan'],
  [/(?:\.lock|\.lockb)$/i, '\uf023', 'gray'],
  [/^\.git/i, '\ue702', 'orange'],
  [/(?:\.(?:ya?ml|toml|ini|conf|cfg)|^\.env.*|^\.[\w-]+rc)$/i, '\uf013', 'gray'],
]

function Glyph({ glyph, tint }: { glyph: string; tint: string }) {
  return (
    <span class="file-icon" data-tint={tint} aria-hidden="true">
      {glyph}
    </span>
  )
}

export function FileIcon({ name }: { name: string }) {
  const [, glyph, tint] = fileIcons.find(([names]) => names.test(name)) ?? [null, '\uf15c', 'gray']
  return <Glyph glyph={glyph} tint={tint} />
}

export function FolderLinkIcon() {
  return <Glyph glyph={'\uf482'} tint="folder" />
}

export function FolderIcon({ open }: { open: boolean }) {
  return <Glyph glyph={open ? '\uf07c' : '\uf07b'} tint="folder" />
}
