import type { Signal } from 'hono/jsx/signal'
import { inOrder } from '../projects/projects-store'

export function createOrderSaver<T extends Record<K, string>, K extends string>({
  items,
  key,
  requestSave,
  error,
}: {
  items: Signal<T[] | null>
  key: K
  requestSave: (order: string[]) => Promise<Pick<Response, 'ok' | 'json'>>
  error: Signal<string>
}) {
  let requestedOrder: string[] | null = null
  let savedOrder: string[] = []
  let savedCount = 0

  const orderOf = (list: T[] | null) => (list ?? []).map((item): string => item[key])
  const showInOrder = (order: string[]) => {
    items.value = inOrder(items.value ?? [], order, key)
  }

  async function save(order: string[]) {
    error.value = ''
    try {
      const response = await requestSave(order)
      if (response.ok) return true
      error.value = (await response.json()).error
    } catch {
      error.value = '並び順を保存できませんでした'
    }
    return false
  }

  async function reorder(order: string[]) {
    const alreadySaving = !!requestedOrder
    if (!alreadySaving) savedOrder = orderOf(items.value)
    requestedOrder = order
    showInOrder(order)
    if (alreadySaving) return
    let savingOrder: string[]
    do {
      savingOrder = requestedOrder
      if (await save(savingOrder)) {
        savedOrder = savingOrder
        savedCount++
      }
    } while (requestedOrder !== savingOrder)
    requestedOrder = null
    showInOrder(savedOrder)
  }

  function beginFetch() {
    const savedCountAtStart = savedCount
    return (fetched: T[]) => {
      const savedSinceStart = savedCount !== savedCountAtStart
      if (!savedSinceStart) savedOrder = orderOf(fetched)
      const keepsShownOrder = !!requestedOrder || savedSinceStart
      return keepsShownOrder ? inOrder(fetched, orderOf(items.value), key) : fetched
    }
  }

  return { reorder, beginFetch }
}
