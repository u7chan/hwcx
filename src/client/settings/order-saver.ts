import type { Signal } from 'hono/jsx/signal'

export function createOrderSaver({
  readOrder,
  showInOrder,
  requestSave,
  error,
}: {
  readOrder: () => string[]
  showInOrder: (order: string[]) => void
  requestSave: (order: string[]) => Promise<Pick<Response, 'ok' | 'json'>>
  error: Signal<string>
}) {
  let requestedOrder: string[] | null = null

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

  return async (order: string[]) => {
    let savedOrder = readOrder()
    const alreadySaving = !!requestedOrder
    requestedOrder = order
    showInOrder(order)
    if (alreadySaving) return
    let savingOrder: string[]
    do {
      savingOrder = requestedOrder
      if (await save(savingOrder)) savedOrder = savingOrder
    } while (requestedOrder !== savingOrder)
    requestedOrder = null
    showInOrder(savedOrder)
  }
}
