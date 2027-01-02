import { useEffect, useRef, useState } from 'hono/jsx'
import type { SlashItem, SlashItemGroup } from '../../shared/slash-items'
import { loadSlashItems, slashItems } from './slash-items-store'
import './slash-menu.css'

const groupLabels: Record<SlashItemGroup, string> = {
  command: 'コマンド',
  skill: 'スキル',
  builtin: 'ビルトイン',
}
const groupOrder = Object.keys(groupLabels) as SlashItemGroup[]

function commandAtCaret({ value, selectionStart, selectionEnd }: HTMLTextAreaElement) {
  const [, indent, command] = /^(\s*)(\/\S*)/.exec(value) ?? []
  if (indent === undefined || !command || selectionStart !== selectionEnd) return null
  const end = indent.length + command.length
  return selectionStart > indent.length && selectionStart <= end
    ? { start: indent.length, end, text: command }
    : null
}

function matchingItems(items: SlashItem[], command: string) {
  const query = command.slice(1).toLowerCase()
  if (!query) return groupOrder.flatMap((group) => items.filter((item) => item.group === group))
  const rank = ({ name }: SlashItem) => {
    const lowered = name.toLowerCase()
    if (lowered === query) return 0
    if (lowered.startsWith(query)) return 1
    return lowered.includes(query) ? 2 : 3
  }
  return items.filter((item) => rank(item) < 3).sort((a, b) => rank(a) - rank(b))
}

export function useSlashMenu(agentId: string, onComplete: (field: HTMLTextAreaElement) => void) {
  const [command, setCommand] = useState<string | null>(null)
  const [requestedIndex, setActiveIndex] = useState(0)
  const items = command === null ? [] : matchingItems(slashItems.value, command)
  const activeIndex = Math.min(requestedIndex, Math.max(0, items.length - 1))
  const open = command !== null

  useEffect(() => {
    if (!open) return
    const closeOnPressOutside = ({ target }: PointerEvent) => {
      const keepsMenu = '.slash-menu, .composer textarea, .composer .expand'
      if (!(target as Element).closest(keepsMenu)) close()
    }
    document.addEventListener('pointerdown', closeOnPressOutside)
    return () => document.removeEventListener('pointerdown', closeOnPressOutside)
  }, [open])

  function follow(field: HTMLTextAreaElement) {
    const next = commandAtCaret(field)?.text ?? null
    if (next === command) return
    if (next !== null && command === null) void loadSlashItems(agentId)
    setCommand(next)
    setActiveIndex(0)
  }

  function close() {
    setCommand(null)
  }

  function complete(field: HTMLTextAreaElement, { insertText }: SlashItem) {
    const target = commandAtCaret(field)
    if (!target) return close()
    const rest = field.value.slice(target.end)
    const inserted = /^\s/.test(rest) ? insertText.trimEnd() : insertText
    field.value = field.value.slice(0, target.start) + inserted + rest
    const caret = target.start + inserted.length
    field.setSelectionRange(caret, caret)
    close()
    onComplete(field)
  }

  function handleKey(event: KeyboardEvent) {
    const active = items[activeIndex]
    if (!active || event.isComposing || event.keyCode === 229) return false
    const field = event.currentTarget as HTMLTextAreaElement
    if (!commandAtCaret(field)) {
      close()
      return false
    }
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key]
    if (step) setActiveIndex((activeIndex + step + items.length) % items.length)
    else if (event.key === 'Escape') close()
    else if ((event.key === 'Enter' || event.key === 'Tab') && !event.shiftKey) {
      if (event.key === 'Enter' && active.insertText.trim() === command) return false
      complete(field, active)
    } else return false
    event.preventDefault()
    return true
  }

  return {
    items,
    grouped: command === '/',
    activeIndex,
    setActiveIndex,
    follow,
    close,
    complete,
    handleKey,
  }
}

export function SlashMenu({
  items,
  grouped,
  activeIndex,
  onActivate,
  onSelect,
}: {
  items: SlashItem[]
  grouped: boolean
  activeIndex: number
  onActivate: (index: number) => void
  onSelect: (item: SlashItem) => void
}) {
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const option = list.current?.querySelectorAll('button')[activeIndex]
    if (!list.current || !option) return
    const previous = option.previousElementSibling
    const heading = previous?.matches('.slash-heading') ? (previous as HTMLElement) : null
    const top = activeIndex ? (heading ?? option).offsetTop : 0
    const bottom = option.offsetTop + option.offsetHeight - list.current.clientHeight
    list.current.scrollTop = Math.min(top, Math.max(bottom, list.current.scrollTop))
  }, [activeIndex, items.length])
  return (
    <div
      class="slash-menu"
      role="listbox"
      ref={list}
      hidden={!items.length}
      onMouseDown={(event) => event.preventDefault()}
    >
      {items.flatMap((item, index) => [
        grouped && item.group !== items[index - 1]?.group && (
          <div key={item.group} class="slash-heading">
            {groupLabels[item.group]}
          </div>
        ),
        <button
          key={item.insertText}
          type="button"
          role="option"
          tabindex={-1}
          aria-selected={index === activeIndex ? 'true' : 'false'}
          onPointerMove={(event) => {
            if (event.pointerType === 'mouse' && index !== activeIndex) onActivate(index)
          }}
          onClick={() => onSelect(item)}
        >
          <span class="slash-name">{item.insertText.trim()}</span>
          <span class="slash-description">{item.description}</span>
        </button>,
      ])}
    </div>
  )
}
