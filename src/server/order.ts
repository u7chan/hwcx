import { validator } from 'hono/validator'

export const orderValidator = validator('json', (body: { ids: string[] }, c) => {
  if (!Array.isArray(body?.ids)) return c.json({ error: '並び順を指定してください' }, 400)
  return { ids: body.ids }
})

export function reorder<T extends { id: string }>(items: T[], ids: string[]) {
  const reordered = ids.flatMap((id) => items.filter((item) => item.id === id))
  const complete = reordered.length === items.length && ids.length === items.length
  if (complete && new Set(ids).size === ids.length) return reordered
}
