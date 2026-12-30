import { rmSync, writeFileSync } from 'node:fs'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { createApi } from '../../../src/server/api'
import { findDelegationPrompt } from '../../../src/server/messaging/delegation-prompts'
import {
  connectionCheckPrompt,
  designReviewPrompt,
  maxDelegationNameLength,
  maxDelegationTextLength,
  maxSourceInstructionLength,
  implementationPrompt,
  reviewPrompt,
} from '../../../src/shared/delegation'
import { createSandbox, submit } from '../../helpers'

let dir: string
beforeEach(async () => {
  dir = await createSandbox()
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

test('delegation prompts start with a review and keep additions, edits and removals', async () => {
  const app = createApi(dir)
  const headers = { 'Content-Type': 'application/json', cookie: '' }
  const call = (method: string, path = '', body?: object) =>
    app.request('/delegation-prompts' + path, {
      method,
      headers,
      body: body && JSON.stringify(body),
    })
  expect((await call('GET')).status).toBe(401)
  headers.cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
  const names = async (response: Response) =>
    (await response.json()).prompts.map(({ name }: { name: string }) => name)
  expect(await names(await call('GET'))).toEqual([
    'コードレビュー依頼',
    '設計レビュー依頼',
    '実装依頼',
  ])
  const text = '一行目\r\n二行目'
  const options = { icon: 'bug', acceptsMessage: false, sourceInstruction: '' }
  for (const invalid of [
    { name: ' ', text },
    { name: '改\n行', text },
    { name: 'a'.repeat(maxDelegationNameLength + 1), text },
    { name: 'テスト', text: ' ' },
    { name: 'テスト', text: '\u0007' },
    { name: 'テスト', text: 'a'.repeat(maxDelegationTextLength + 1) },
    { name: 'テスト' },
    { name: 'テスト', text, icon: 'signal' },
    { name: 'テスト', text, acceptsMessage: 'yes' },
    { name: 'テスト', text, sourceInstruction: 1 },
    { name: 'テスト', text, sourceInstruction: 'a'.repeat(maxSourceInstructionLength + 1) },
  ])
    expect((await call('POST', '', { ...options, ...invalid })).status).toBe(400)
  for (const name of [
    'コードレビュー依頼',
    '設計レビュー依頼',
    '実装依頼',
    connectionCheckPrompt.name,
  ])
    expect((await call('POST', '', { name, text, ...options })).status).toBe(409)
  const added = (
    await (await call('POST', '', { name: ' テスト ', text, ...options })).json()
  ).prompts.at(-1)
  expect(added).toMatchObject({ name: 'テスト', text: '一行目\n二行目', ...options })
  expect(findDelegationPrompt(dir, added.id)).toEqual(added)
  const path = '/' + added.id
  expect((await call('PUT', path, { name: 'コードレビュー依頼', text, ...options })).status).toBe(
    409,
  )
  expect((await call('PUT', path, { name: 'テスト', text: '更新', ...options })).status).toBe(200)
  expect(findDelegationPrompt(dir, added.id)?.text).toBe('更新')
  expect((await call('DELETE', '/implementation')).status).toBe(400)
  expect((await call('DELETE', '/design-review')).status).toBe(400)
  expect((await call('DELETE', '/review')).status).toBe(400)
  expect(await names(await call('DELETE', path))).toEqual([
    'コードレビュー依頼',
    '設計レビュー依頼',
    '実装依頼',
  ])
  expect((await call('PUT', path, { name: 'テスト', text, ...options })).status).toBe(404)
  await call('DELETE', '/' + connectionCheckPrompt.id)
  expect(findDelegationPrompt(dir, connectionCheckPrompt.id)).toEqual(connectionCheckPrompt)
})

test('delegation prompts can be reordered and the order survives edits and restart', async () => {
  const headers = { 'Content-Type': 'application/json', cookie: '' }
  const app = createApi(dir)
  const call = (method: string, path = '', body?: object) =>
    app.request('/delegation-prompts' + path, {
      method,
      headers,
      body: body && JSON.stringify(body),
    })
  const reorder = (order: unknown) => call('PUT', '/order', order as object)
  expect((await reorder({ ids: [] })).status).toBe(401)
  headers.cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
  const ids = async (response: Response) =>
    (await response.json()).prompts.map(({ id }: { id: string }) => id)
  const { id: _, ...input } = { ...reviewPrompt, name: 'テスト' }
  const custom = (await ids(await call('POST', '', input))).at(-1)
  const order = [custom, 'implementation', 'design-review', 'review']
  expect(await ids(await reorder({ ids: order }))).toEqual(order)
  for (const invalid of [
    order.slice(1),
    [custom, custom, 'design-review', 'review'],
    [...order, 'removed'],
  ])
    expect((await reorder({ ids: invalid })).status).toBe(409)
  expect((await reorder({})).status).toBe(400)
  await call('PUT', '/review', { ...input, name: 'レビュー' })
  const restarted = await createApi(dir).request('/delegation-prompts', { headers })
  expect(await ids(restarted)).toEqual(order)
})

test('missing built-in prompts are restored alongside saved prompts', () => {
  const custom = { ...reviewPrompt, id: 'custom', name: 'テスト' }
  writeFileSync(dir + '/delegation-prompts.json', JSON.stringify([custom]))
  expect(findDelegationPrompt(dir, implementationPrompt.id)).toEqual(implementationPrompt)
  expect(findDelegationPrompt(dir, designReviewPrompt.id)).toEqual(designReviewPrompt)
  expect(findDelegationPrompt(dir, reviewPrompt.id)).toEqual(reviewPrompt)
  expect(findDelegationPrompt(dir, custom.id)).toEqual(custom)
})

test('a saved prompt sharing a name with a built-in prompt can be edited without renaming', async () => {
  const app = createApi(dir)
  const cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
  const custom = { ...designReviewPrompt, id: 'custom', text: '自作' }
  writeFileSync(dir + '/delegation-prompts.json', JSON.stringify([custom]))
  const save = (id: string, body: object) =>
    app.request('/delegation-prompts/' + id, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', cookie },
      body: JSON.stringify(body),
    })
  expect((await save('custom', { ...custom, text: '更新' })).status).toBe(200)
  expect(findDelegationPrompt(dir, 'custom')?.text).toBe('更新')
  expect(findDelegationPrompt(dir, designReviewPrompt.id)).toEqual(designReviewPrompt)
  expect((await save('custom', { ...custom, name: reviewPrompt.name })).status).toBe(409)
})
