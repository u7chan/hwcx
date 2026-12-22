import type { Child } from 'hono/jsx'
import { useLayoutEffect, useRef } from 'hono/jsx'
import { Spinner } from '../projects/status-icon'
import { StrokeIcon, refreshIconPath } from '../projects/stroke-icon'
import {
  leaveSettingsPage,
  parentPage,
  settingsPage,
  type SettingsPage,
} from './settings-page-store'

const scrollTops = new Map<SettingsPage, number>()
let previousPage: SettingsPage | null = null

export function forgetSettingsPosition() {
  previousPage = null
}

export function SettingsLayout({
  page,
  title,
  action,
  busy = false,
  children,
}: {
  page: SettingsPage
  title: string
  action?: Child
  busy?: boolean
  children: Child
}) {
  const body = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const returned = !!previousPage && parentPage(previousPage) === page
    const moved = !!previousPage && previousPage !== page
    previousPage = page
    if (returned) body.current?.scrollTo(0, scrollTops.get(page) ?? 0)
    if (!moved || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    content.current?.animate(
      [{ opacity: 0, transform: `translateX(${returned ? -32 : 32}px)` }, {}],
      { duration: 220, easing: 'cubic-bezier(0.2, 0.8, 0.3, 1)' },
    )
  }, [])

  return (
    <>
      <header class="settings-header">
        <button
          type="button"
          class="settings-header-button"
          disabled={busy}
          onClick={leaveSettingsPage}
        >
          <StrokeIcon path="m15 18-6-6 6-6" size={22} />
        </button>
        <h2>{title}</h2>
        {action}
      </header>
      <div
        class="settings-body"
        ref={body}
        onScroll={() => {
          if (settingsPage.value === page) scrollTops.set(page, body.current?.scrollTop ?? 0)
        }}
      >
        <div class="settings-content" data-page={page} ref={content}>
          {children}
        </div>
      </div>
    </>
  )
}

export function SettingsGroup({
  title,
  note,
  children,
}: {
  title?: string
  note?: string
  children: Child
}) {
  return (
    <section class="settings-group">
      {title && <h3>{title}</h3>}
      <div class="settings-card">{children}</div>
      {note && <p class="settings-note">{note}</p>}
    </section>
  )
}

export function SettingsLabel({ icon, children }: { icon?: string; children: Child }) {
  return (
    <span class="settings-label">
      {icon && <StrokeIcon path={icon} size={18} />}
      <span>{children}</span>
    </span>
  )
}

export function SettingsLink({
  icon,
  label,
  note,
  failed = false,
  onOpen,
}: {
  icon: string
  label: string
  note?: string
  failed?: boolean
  onOpen: () => void
}) {
  return (
    <button type="button" class="settings-row" onClick={onOpen}>
      <SettingsLabel icon={icon}>{label}</SettingsLabel>
      {note && (
        <span class="settings-row-note" data-failed={String(failed)}>
          {note}
        </span>
      )}
      <StrokeIcon path="m9 18 6-6-6-6" size={16} />
    </button>
  )
}

export function RefreshButton({
  loading,
  disabled = loading,
  onRefresh,
}: {
  loading: boolean
  disabled?: boolean
  onRefresh: () => void
}) {
  return (
    <button
      type="button"
      class="settings-header-button settings-header-action"
      disabled={disabled}
      onClick={onRefresh}
    >
      {loading ? <Spinner size={18} /> : <StrokeIcon path={refreshIconPath} size={18} />}
    </button>
  )
}

export function SaveButton({
  saving,
  unsaved,
  onSave,
}: {
  saving: boolean
  unsaved: boolean
  onSave: () => Promise<boolean>
}) {
  return (
    <button
      type="button"
      class="settings-save"
      disabled={saving || !unsaved}
      onClick={async () => {
        if (await onSave()) leaveSettingsPage()
      }}
    >
      {saving && <Spinner />}
      保存
    </button>
  )
}
