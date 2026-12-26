import type { Child } from 'hono/jsx'
import { useLayoutEffect, useRef } from 'hono/jsx'
import { Page } from '../page'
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
  useLayoutEffect(() => {
    const returned = !!previousPage && parentPage(previousPage) === page
    previousPage = page
    if (returned) body.current?.scrollTo(0, scrollTops.get(page) ?? 0)
  }, [])

  return (
    <Page
      title={title}
      action={action}
      busy={busy}
      bodyRef={body}
      name={page}
      onBack={leaveSettingsPage}
      onScroll={() => {
        if (settingsPage.value === page) scrollTops.set(page, body.current?.scrollTop ?? 0)
      }}
    >
      {children}
    </Page>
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

export function ChoiceRow({
  icon,
  label,
  hint,
  children,
}: {
  icon?: string
  label: string
  hint?: Child
  children: Child
}) {
  return (
    <div class="settings-row settings-choice">
      <span class="settings-choice-label">
        <SettingsLabel icon={icon}>{label}</SettingsLabel>
        {hint}
      </span>
      {children}
    </div>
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
      class="page-header-button page-header-action"
      disabled={disabled}
      onClick={onRefresh}
    >
      {loading ? <Spinner size={18} /> : <StrokeIcon path={refreshIconPath} size={18} />}
    </button>
  )
}

export function SaveButton({
  label = '保存',
  saving,
  unsaved,
  onSave,
}: {
  label?: string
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
      {label}
    </button>
  )
}
