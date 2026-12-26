import { Hono } from 'hono'
import { validator } from 'hono/validator'
import {
  browserExposedPrefix,
  maxEnvironmentKeyLength,
  maxEnvironmentValueLength,
  type EnvironmentVariableChange,
  type NewEnvironmentVariable,
} from '../../shared/environment'
import { envKeyPattern } from '../../shared/env-file'
import type { AuthBindings } from '../auth/auth'
import { isRegisteredProject } from '../projects/registry'
import { environmentFolders } from './folders'
import {
  addVariable,
  changeVariable,
  listVariables,
  removeVariable,
  storedVariables,
} from './variables'

const invalidError = '入力内容を確認してください'
const missingProjectError = 'プロジェクトが見つかりません'
const missingValueError = '値を入力してください'
const duplicateError = '同じ範囲に同じ名前のキーがあります'

function isFolder(folder: string) {
  if (!folder) return true
  return (
    !/\p{Cc}/u.test(folder) && folder.split('/').every((name) => !['', '.', '..'].includes(name))
  )
}

function normalizeValue(value: string) {
  return value.replaceAll('\r\n', '\n').trim()
}

function changeError({ folder, key, value = '' }: EnvironmentVariableChange) {
  if (!isFolder(folder)) return '対象フォルダーを確認してください'
  if (!envKeyPattern.test(key)) return 'キーは英数字と _ で入力してください。先頭に数字は使えません'
  if (key.length > maxEnvironmentKeyLength)
    return `キーは${maxEnvironmentKeyLength}文字以内で入力してください`
  if (value.length > maxEnvironmentValueLength || value.includes('\0'))
    return `値は${maxEnvironmentValueLength}文字以内のテキストで入力してください`
}

function exposureError(key: string, secret: boolean) {
  const prefix = secret && browserExposedPrefix(key)
  if (prefix) return `${prefix} で始まるキーはブラウザに公開されるため、シークレットにできません`
}

function isChange(body: EnvironmentVariableChange) {
  return (
    typeof body?.folder === 'string' &&
    typeof body.key === 'string' &&
    (body.value === undefined || typeof body.value === 'string')
  )
}

export function environmentRoutes(dir: string) {
  function isTaken(
    { projectId, folder, key }: Pick<NewEnvironmentVariable, 'projectId' | 'folder' | 'key'>,
    ownId?: string,
  ) {
    return storedVariables(dir).some(
      (variable) =>
        variable.id !== ownId &&
        variable.projectId === projectId &&
        variable.folder === folder &&
        variable.key === key,
    )
  }

  return new Hono<{ Bindings: AuthBindings }>()
    .get('/environment', (c) => c.json({ variables: listVariables(dir) }, 200))
    .post(
      '/environment',
      validator('json', (body: NewEnvironmentVariable, c) => {
        if (
          !isChange(body) ||
          typeof body.secret !== 'boolean' ||
          (body.projectId === undefined ? body.folder : typeof body.projectId !== 'string')
        )
          return c.json({ error: invalidError }, 400)
        const { projectId, folder, key, secret } = body
        const value = normalizeValue(body.value ?? '')
        const error =
          changeError({ folder, key, value }) ??
          exposureError(key, secret) ??
          (value ? undefined : missingValueError)
        return error
          ? c.json({ error }, 400)
          : { ...(projectId !== undefined && { projectId }), folder, key, secret, value }
      }),
      (c) => {
        const variable = c.req.valid('json')
        if (variable.projectId !== undefined && !isRegisteredProject(dir, variable.projectId))
          return c.json({ error: missingProjectError }, 404)
        if (isTaken(variable)) return c.json({ error: duplicateError }, 409)
        addVariable(dir, variable)
        return c.json({ variables: listVariables(dir) }, 200)
      },
    )
    .put(
      '/environment/:id',
      validator('json', (body: EnvironmentVariableChange, c) => {
        if (!isChange(body)) return c.json({ error: invalidError }, 400)
        const { folder, key } = body
        const change = { folder, key, value: normalizeValue(body.value ?? '') }
        const error = changeError(change)
        return error ? c.json({ error }, 400) : change
      }),
      (c) => {
        const id = c.req.param('id')
        const change = c.req.valid('json')
        const current = storedVariables(dir).find((variable) => variable.id === id)
        if (!current) return c.json({ error: 'このキーは削除されています' }, 404)
        const { projectId, secret } = current
        const error =
          exposureError(change.key, secret) ??
          (secret || change.value ? undefined : missingValueError) ??
          (projectId === undefined && change.folder ? invalidError : undefined)
        if (error) return c.json({ error }, 400)
        if (isTaken({ ...change, projectId }, id)) return c.json({ error: duplicateError }, 409)
        changeVariable(dir, id, change)
        return c.json({ variables: listVariables(dir) }, 200)
      },
    )
    .delete('/environment/:id', (c) => {
      removeVariable(dir, c.req.param('id'))
      return c.json({ variables: listVariables(dir) }, 200)
    })
    .get('/projects/:projectId/environment-folders', async (c) => {
      const folders = await environmentFolders(dir, c.req.param('projectId'))
      return folders ? c.json({ folders }, 200) : c.json({ error: missingProjectError }, 404)
    })
}
