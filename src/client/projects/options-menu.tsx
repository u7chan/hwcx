import { useId } from 'hono/jsx'
import type { Child, RefObject } from 'hono/jsx'
import './options-menu.css'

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
          const rect = (event.currentTarget as HTMLButtonElement).getBoundingClientRect()
          const menu = menuRef.current
          if (!menu) return
          if (!menu.matches(':popover-open')) onOpen?.()
          const above =
            innerHeight - rect.bottom < menuHeight && rect.top > innerHeight - rect.bottom
          menu.style.top = above ? 'auto' : rect.bottom + 'px'
          menu.style.bottom = above ? innerHeight - rect.top + 'px' : 'auto'
          menu.style.right = Math.min(innerWidth - rect.right, innerWidth - 224) + 'px'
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
