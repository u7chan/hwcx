import { type Child, useEffect, useLayoutEffect, useRef, useState } from 'hono/jsx'
import './copy-button.css'

function copyWithoutClipboardApi(text: string, button: HTMLButtonElement) {
  const selection = getSelection()
  const selected = selection?.isCollapsed === false ? selection.getRangeAt(0).cloneRange() : null
  const area = document.createElement('textarea')
  area.value = text
  area.readOnly = true
  area.style.position = 'fixed'
  area.style.opacity = '0'
  area.style.fontSize = '16px'
  button.after(area)
  area.select()
  area.setSelectionRange(0, text.length)
  const copied = document.execCommand('copy')
  area.remove()
  button.focus({ preventScroll: true })
  if (selected) {
    selection?.removeAllRanges()
    selection?.addRange(selected)
  }
  return copied
}

export async function copyText(text: string, button: HTMLButtonElement) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return copyWithoutClipboardApi(text, button)
  }
}

export function useCopied() {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1600)
    return () => clearTimeout(timer)
  }, [copied])
  return [copied, setCopied] as const
}

const copyPath = 'M8 10 Q8 8 10 8 L19 8 Q21 8 21 10 L21 19 Q21 21 19 21 L10 21 Q8 21 8 19 L8 10'
const checkPath = 'M4 12 Q4 12 4 12 L9 17 Q9 17 9 17 L20 6 Q20 6 20 6 L9 17 Q9 17 9 17 L4 12'

export function CopyIcon({ copied, strokeWidth = 1.8 }: { copied: boolean; strokeWidth?: number }) {
  const animation = useRef<SVGAnimateElement>(null)
  const previousCopied = useRef(false)
  useLayoutEffect(() => {
    if (previousCopied.current === copied) return
    previousCopied.current = copied
    if (matchMedia('(prefers-reduced-motion: no-preference)').matches) {
      animation.current?.beginElement()
    }
  }, [copied])
  return (
    <svg
      class="copy-icon"
      data-copied={String(copied)}
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width={strokeWidth}
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path class="copy-back" d="M15 5V4Q15 3 14 3H4Q3 3 3 4V14Q3 15 4 15H5" />
      <path d={copied ? checkPath : copyPath}>
        <animate
          ref={animation}
          attributeName="d"
          from={copied ? copyPath : checkPath}
          to={copied ? checkPath : copyPath}
          dur="220ms"
          begin="indefinite"
        />
      </path>
    </svg>
  )
}

export function CopyButton({
  text,
  label,
  tabIndex,
}: {
  text: string
  label?: Child
  tabIndex?: number
}) {
  const [copied, setCopied] = useCopied()
  return (
    <button
      type="button"
      class="copy-button"
      tabIndex={tabIndex}
      data-copied={String(copied)}
      onClick={async (event) =>
        setCopied(await copyText(text, event.currentTarget as HTMLButtonElement))
      }
    >
      <CopyIcon copied={copied} strokeWidth={2} />
      {label}
    </button>
  )
}
