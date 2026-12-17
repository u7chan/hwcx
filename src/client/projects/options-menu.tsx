import { useId } from 'hono/jsx'
import type { Child, RefObject } from 'hono/jsx'
import './options-menu.css'

export function placeMenu(menu: HTMLElement, trigger: HTMLElement, menuHeight: number) {
  const rect = trigger.getBoundingClientRect()
  const above = innerHeight - rect.bottom < menuHeight && rect.top > innerHeight - rect.bottom
  menu.style.top = above ? 'auto' : rect.bottom + 'px'
  menu.style.bottom = above ? innerHeight - rect.top + 'px' : 'auto'
  menu.style.right = Math.min(innerWidth - rect.right, innerWidth - 224) + 'px'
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
