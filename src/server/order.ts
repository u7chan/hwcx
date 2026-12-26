import { validator } from 'hono/validator'

export const orderValidator = validator('json', (body: { ids: string[] }, c) => {
  if (!Array.isArray(body?.ids)) return c.json({ error: '並び順を指定してください' }, 400)
  return { ids: body.ids }
})

export function reorder<T extends Record<K, string>, K extends string = 'id'>(
  items: T[],
  ids: string[],
  key = 'id' as K,
) {
  const reordered = ids.flatMap((id) => items.filter((item) => item[key] === id))
  const complete = reordered.length === items.length && ids.length === items.length
  if (complete && new Set(ids).size === ids.length) return reordered
}
