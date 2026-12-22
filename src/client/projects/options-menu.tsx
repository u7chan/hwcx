import { useId, useRef } from 'hono/jsx'
import type { Child, RefObject } from 'hono/jsx'
import { signal } from 'hono/jsx/signal'
import './options-menu.css'
import { StrokeIcon } from './stroke-icon'

const besideQuery = matchMedia('(hover: hover) and (pointer: fine) and (min-width: 768px)')
const opensBeside = signal(besideQuery.matches)
besideQuery.addEventListener('change', () => {
  opensBeside.value = besideQuery.matches
})

const hoverDelay = 180

export function placeMenu(menu: HTMLElement, trigger: HTMLElement, menuHeight: number) {
  const rect = trigger.getBoundingClientRect()
  const above = innerHeight - rect.bottom < menuHeight && rect.top > innerHeight - rect.bottom
  menu.style.top = above ? 'auto' : rect.bottom + 'px'
  menu.style.bottom = above ? innerHeight - rect.top + 'px' : 'auto'
  menu.style.right = Math.min(innerWidth - rect.right, innerWidth - 268) + 'px'
}

export function OptionsMenu({
  triggerClass,
  menuHeight,
  menuRef,
  onOpen,
  children,
}: {
  triggerClass: string
  menuHeight: number
  menuRef: RefObject<HTMLDivElement | null>
  onOpen?: () => void
  children: Child
}) {
  const id = useId()
  return (
    <>
      <button
        type="button"
        class={triggerClass}
        popovertarget={id}
        onClick={(event) => {
          const menu = menuRef.current
          if (!menu) return
          if (!menu.matches(':popover-open')) onOpen?.()
          placeMenu(menu, event.currentTarget as HTMLButtonElement, menuHeight)
        }}
      >
        ⋯
      </button>
      <div id={id} class="agent-menu" popover="auto" ref={menuRef}>
        {children}
      </div>
    </>
  )
}

export function Submenu({
  icon,
  label,
  note,
  onSlide,
  children,
}: {
  icon: Child
  label: string
  note?: Child
  onSlide: () => void
  children: Child
}) {
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const submenu = useRef<HTMLDivElement>(null)
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const beside = opensBeside.value
  const afterHoverDelay = (action: () => void) => {
    clearTimeout(hoverTimer.current)
    hoverTimer.current = setTimeout(action, hoverDelay)
  }
  const openByHover = () => {
    const source = trigger.current
    if (source?.closest('[popover]:popover-open')) submenu.current?.showPopover({ source })
  }
  return (
    <div
      onPointerEnter={() => beside && afterHoverDelay(openByHover)}
      onPointerLeave={() => beside && afterHoverDelay(() => submenu.current?.hidePopover())}
    >
      <button
        type="button"
        ref={trigger}
        popovertarget={beside ? id : undefined}
        popovertargetaction="show"
        onClick={() => !beside && onSlide()}
      >
        {icon}
        {label}
        <span class="submenu-mark">
          {note && <span class="menu-note">{note}</span>}
          <StrokeIcon path="m9 18 6-6-6-6" size={16} />
        </span>
      </button>
      {beside && (
        <div id={id} class="agent-menu submenu" popover="auto" ref={submenu}>
          {children}
        </div>
      )}
    </div>
  )
}

export function SlidSubmenu({
  label,
  onBack,
  children,
}: {
  label: string
  onBack: () => void
  children: Child
}) {
  return (
    <div>
      <button type="button" onClick={onBack}>
        <StrokeIcon path="m15 18-6-6 6-6" />
        {label}
      </button>
      {children}
    </div>
  )
}
