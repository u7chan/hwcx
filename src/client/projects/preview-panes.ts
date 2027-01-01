import { useEffect, useLayoutEffect, useRef } from 'hono/jsx'
import {
  fileListShown,
  filePreview,
  filePreviewOpen,
  previewRestored,
  setPreviewBesideChat,
  setTreeBesidePreview,
  showFileList,
} from './file-preview-store'
import { rememberedListScroll } from './file-tree-store'

const minPaneWidth = 400
const minSideBySideWidth = 2 * minPaneWidth
const minChatBesidePanesWidth = 320
const minTreeBesidePreviewWidth = minChatBesidePanesWidth + 2 * minPaneWidth

export type Panes = 'tree' | 'page' | 'both'

const firstPage = 1
export const fileFromListPage = 2

export function previewPagesInHistory(): number {
  return history.state?.filePreview ?? 0
}

function pushPreviewHistory(pages: number) {
  for (let page = previewPagesInHistory() + 1; page <= pages; page++)
    history.pushState({ filePreview: page }, '')
}

export function backToFileList() {
  if (previewPagesInHistory() === fileFromListPage) history.back()
  else showFileList()
}

function closeOnBack(preview: HTMLDialogElement, event: PopStateEvent) {
  preview.close()
  const browserAnimatesBack = event.hasUAVisualTransition ?? true
  if (browserAnimatesBack) preview.getAnimations().forEach((animation) => animation.finish())
}

export function useSideBySideWhenWide(
  dialog: { current: HTMLDialogElement | null },
  open: boolean,
  browserMovesPage: { current: boolean },
) {
  useEffect(() => {
    const preview = dialog.current
    const host = preview?.parentElement
    if (!preview) return
    if (!open) {
      if (preview.open) preview.close()
      return
    }
    if (!host || !preview.isConnected || !filePreviewOpen.peek()) return
    const place = () => {
      const sideBySide = host.clientWidth >= minSideBySideWidth
      setTreeBesidePreview(host.clientWidth >= minTreeBesidePreviewWidth)
      const alreadyPlaced = preview.open && sideBySide === !preview.matches(':modal')
      if (alreadyPlaced) return
      const listScroll = rememberedListScroll()
      preview.close()
      preview.classList.toggle('side-by-side', sideBySide)
      setPreviewBesideChat(sideBySide)
      if (sideBySide) preview.show()
      else {
        const pages = fileListShown.peek() && filePreview.peek() ? fileFromListPage : firstPage
        pushPreviewHistory(pages)
        preview.showModal()
      }
      preview.querySelector('.file-rows')?.scrollTo(0, listScroll)
      if (previewRestored.peek())
        for (const element of [preview, host])
          element.getAnimations().forEach((animation) => animation.finish())
    }
    place()
    const onPopState = (event: PopStateEvent) => {
      if (previewPagesInHistory()) {
        if (!fileListShown.peek()) return
        browserMovesPage.current = event.hasUAVisualTransition ?? true
        showFileList()
      } else if (preview.matches(':modal')) closeOnBack(preview, event)
    }
    window.addEventListener('popstate', onPopState)
    const observer = new ResizeObserver(() => {
      if (preview.open && preview.isConnected) place()
    })
    observer.observe(host)
    return () => {
      observer.disconnect()
      window.removeEventListener('popstate', onPopState)
    }
  }, [open])
}

export function useSlideBetweenPages(
  dialog: { current: HTMLDialogElement | null },
  panes: Panes,
  browserMovesPage: { current: boolean },
) {
  const shownPanes = useRef(panes)
  useLayoutEffect(() => {
    const movedByBrowser = browserMovesPage.current
    browserMovesPage.current = false
    if (shownPanes.current === panes) return
    const pageSwitched = shownPanes.current !== 'both' && panes !== 'both'
    shownPanes.current = panes
    const listing = panes === 'tree'
    const still =
      !pageSwitched ||
      movedByBrowser ||
      previewRestored.peek() ||
      !dialog.current?.open ||
      matchMedia('(prefers-reduced-motion: reduce)').matches
    if (still) return
    dialog.current
      ?.querySelector(listing ? '.tree-pane' : '.preview-page')
      ?.animate(
        { translate: [listing ? '-20px' : '20px', '0px'], opacity: [0, 1] },
        { duration: 200, easing: 'cubic-bezier(0.2, 0.8, 0.3, 1)' },
      )
  }, [panes])
}

function paneWidths(handle: HTMLElement) {
  const dialog = handle.closest<HTMLElement>('.file-preview')!
  const host = dialog.parentElement!
  const { right, width } = host.getBoundingClientRect()
  return {
    style: host.parentElement!.style,
    hostWidth: width,
    panelLeft: dialog.getBoundingClientRect().left,
    pageRight:
      dialog.querySelector('.tree-pane:not([hidden])')?.getBoundingClientRect().left ?? right,
    right,
  }
}

function setPreviewWidth(style: CSSStyleDeclaration, width: number, hostWidth: number) {
  style.setProperty('--preview-width', `${(width / hostWidth) * 100}%`)
}

export function resizePanel(left: number, handle: HTMLElement, panes: Panes) {
  const { style, hostWidth, pageRight, right } = paneWidths(handle)
  if (panes === 'tree') style.setProperty('--tree-width', `${right - left}px`)
  else setPreviewWidth(style, pageRight - left, hostWidth)
}

export function resizeTreeBesidePreview(left: number, handle: HTMLElement) {
  const { style, hostWidth, panelLeft, right } = paneWidths(handle)
  const treeLeft = Math.min(Math.max(left, panelLeft + minPaneWidth), right - minPaneWidth)
  style.setProperty('--tree-width', `${right - treeLeft}px`)
  setPreviewWidth(style, treeLeft - panelLeft, hostWidth)
}
