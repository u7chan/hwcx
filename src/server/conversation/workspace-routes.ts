import { type Context, Hono } from 'hono'
import { validator } from 'hono/validator'
import type { EnvEntry } from '../../shared/env-file'
import type { AuthBindings } from '../auth/auth'
import { isOutOfReach } from '../isolation/reach'
import type { Workspace } from '../projects/agents'
import type { workspaceSelector } from '../projects/routes'
import { imageExtensionPattern } from './attachments'
import { commitDiff, commitHashPattern, commitSummary } from './commits'
import { deleteEnvFile, EnvFileError, readEnvFile, readEnvValue, writeEnvFile } from './env-file'
import { linkedFileResponse, zippedFolder } from './linked-files'
import { workspacePage, type PagePreviews } from './page-previews'
import { imageResponse, privateHeaders } from './private-response'
import type { TemporaryFiles } from './temporary-files'
import { workspaceFile } from './workspace-files'
import {
  workspaceDiff,
  workspaceFiles,
  workspaceFolderFiles,
  type WorkspaceFile,
} from './workspace-tree'

const filePathValidator = validator('query', ({ path }, c) =>
  typeof path === 'string' && path
    ? { path }
    : c.json({ error: 'ファイルを指定してください' }, 400),
)

function isEnvChange(entry: unknown): entry is Required<Pick<EnvEntry, 'key' | 'value'>> {
  const { key, value } = (entry ?? {}) as Record<string, unknown>
  return typeof key === 'string' && typeof value === 'string' && !/[\r\n\0]/.test(value)
}

function markOutOfReach(files: WorkspaceFile[], { isolation }: Workspace) {
  if (!isolation) return files
  return files.map((file) =>
    isOutOfReach(isolation, file.path) ? { ...file, outOfReach: true } : file,
  )
}

function envFailure(c: Context, error: unknown) {
  if (error instanceof EnvFileError) return c.json({ error: error.message }, error.status)
  console.error(c.req.path, error)
  return c.json({ error: '.env を操作できません' }, 503)
}

export function workspaceRoutes(
  selectWorkspace: ReturnType<typeof workspaceSelector>,
  { previews, temporaryFiles }: { previews: PagePreviews; temporaryFiles: TemporaryFiles },
) {
  return new Hono<{ Bindings: AuthBindings }>()
    .get('/conversation/workspace-images', selectWorkspace, async (c) => {
      const path = c.req.query('path') ?? ''
      const image = await workspaceFile(
        c.env.workspace!.cwd,
        path,
        imageExtensionPattern,
        await temporaryFiles.allowedPaths(c.env.workspace!.agentId, path),
      )
      return (await imageResponse(image && Bun.file(image.file))) ?? c.notFound()
    })
    .get(
      '/conversation/workspace-tree',
      selectWorkspace,
      validator('query', ({ path }: { path?: string }, c) => {
        if (path === undefined) return {} as { path?: string }
        return typeof path === 'string' && /[^/]\/$/.test(path)
          ? { path }
          : c.json({ error: 'フォルダーを指定してください' }, 400)
      }),
      async (c) => {
        try {
          const { path } = c.req.valid('query')
          const workspace = c.env.workspace!
          const files =
            path === undefined
              ? await workspaceFiles(workspace.cwd)
              : await workspaceFolderFiles(workspace.cwd, path)
          return files
            ? c.json({ files: markOutOfReach(files, workspace) }, 200)
            : c.json({ error: 'フォルダーが見つかりません' }, 404)
        } catch (error) {
          console.error(c.req.path, error)
          return c.json({ error: 'ファイルの一覧を取得できません' }, 503)
        }
      },
    )
    .get('/conversation/workspace-diff', selectWorkspace, filePathValidator, async (c) => {
      try {
        const diff = await workspaceDiff(c.env.workspace!.cwd, c.req.valid('query').path)
        if (diff === 'tooLarge')
          return c.json({ error: '差分が1MBを超えるため表示できません' }, 413)
        return c.body(diff, 200, { ...privateHeaders, 'Content-Type': 'text/plain' })
      } catch (error) {
        console.error(c.req.path, error)
        return c.json({ error: '差分を取得できません' }, 503)
      }
    })
    .get(
      '/conversation/commits',
      selectWorkspace,
      validator('query', ({ hash }, c) =>
        typeof hash === 'string' && commitHashPattern.test(hash)
          ? { hash }
          : c.json({ error: 'コミットを指定してください' }, 400),
      ),
      async (c) => {
        try {
          const summary = await commitSummary(c.env.workspace!.cwd, c.req.valid('query').hash)
          if (!summary) return c.json({ error: 'コミットが見つかりません' }, 404)
          return c.json(summary, 200)
        } catch (error) {
          console.error(c.req.path, error)
          return c.json({ error: 'コミットを読み込めません' }, 503)
        }
      },
    )
    .get(
      '/conversation/commit-diff',
      selectWorkspace,
      validator('query', ({ hash, path }, c) =>
        typeof hash === 'string' && commitHashPattern.test(hash) && typeof path === 'string' && path
          ? { hash, path }
          : c.json({ error: 'コミットとファイルを指定してください' }, 400),
      ),
      async (c) => {
        try {
          const { hash, path } = c.req.valid('query')
          const diff = await commitDiff(c.env.workspace!.cwd, hash, path)
          if (!diff) return c.json({ error: '差分が見つかりません' }, 404)
          if (diff === 'tooLarge')
            return c.json({ error: '差分が1MBを超えるため表示できません' }, 413)
          return c.body(diff, 200, { ...privateHeaders, 'Content-Type': 'text/plain' })
        } catch (error) {
          console.error(c.req.path, error)
          return c.json({ error: '差分を取得できません' }, 503)
        }
      },
    )
    .get(
      '/conversation/workspace-files',
      selectWorkspace,
      validator('query', ({ path }: { path?: string }) => ({ path: path ?? '' })),
      async (c) => {
        const { cwd, agentId } = c.env.workspace!
        const { path } = c.req.valid('query')
        const temporaryPaths = await temporaryFiles.allowedPaths(agentId, path)
        return (await linkedFileResponse(cwd, path, temporaryPaths)) ?? c.notFound()
      },
    )
    .get('/conversation/env-file', selectWorkspace, filePathValidator, async (c) => {
      try {
        return c.json(await readEnvFile(c.env.workspace!.cwd, c.req.valid('query').path), 200)
      } catch (error) {
        return envFailure(c, error)
      }
    })
    .post(
      '/conversation/env-file/value',
      selectWorkspace,
      filePathValidator,
      validator('json', (body: { key: string }, c) =>
        typeof body?.key === 'string'
          ? { key: body.key }
          : c.json({ error: 'キーを指定してください' }, 400),
      ),
      async (c) => {
        try {
          const { path } = c.req.valid('query')
          const value = await readEnvValue(c.env.workspace!.cwd, path, c.req.valid('json').key)
          return c.json({ value }, 200)
        } catch (error) {
          return envFailure(c, error)
        }
      },
    )
    .put(
      '/conversation/env-file',
      selectWorkspace,
      filePathValidator,
      validator('json', (body: { version: string | null; values: EnvEntry[] }, c) => {
        const { version, values } = body ?? {}
        if (
          (version !== null && typeof version !== 'string') ||
          !Array.isArray(values) ||
          !values.every(isEnvChange)
        )
          return c.json({ error: 'キーと値を確認してください' }, 400)
        return { version, values }
      }),
      async (c) => {
        try {
          const { path } = c.req.valid('query')
          return c.json(await writeEnvFile(c.env.workspace!.cwd, path, c.req.valid('json')), 200)
        } catch (error) {
          return envFailure(c, error)
        }
      },
    )
    .delete('/conversation/env-file', selectWorkspace, filePathValidator, async (c) => {
      try {
        await deleteEnvFile(c.env.workspace!.cwd, c.req.valid('query').path)
        return c.json({ ok: true }, 200)
      } catch (error) {
        return envFailure(c, error)
      }
    })
    .get(
      '/conversation/workspace-folders',
      selectWorkspace,
      validator('query', ({ path }, c) =>
        typeof path === 'string' && /[^/]\/$/.test(path)
          ? { path }
          : c.json({ error: 'フォルダーを指定してください' }, 400),
      ),
      async (c) => {
        try {
          const zip = await zippedFolder(c.env.workspace!.cwd, c.req.valid('query').path)
          if (zip === 'tooLarge')
            return c.json({ error: 'フォルダーが1GBを超えるためダウンロードできません' }, 413)
          return zip ?? c.notFound()
        } catch (error) {
          console.error(c.req.path, error)
          return c.json({ error: 'フォルダーを取得できません' }, 503)
        }
      },
    )
    .post(
      '/conversation/previews',
      selectWorkspace,
      validator('json', (body: { path: string }, c) =>
        typeof body?.path === 'string'
          ? { path: body.path }
          : c.json({ error: 'ファイルを指定してください' }, 400),
      ),
      async (c) => {
        const { session, workspace } = c.env
        const { path } = c.req.valid('json')
        const temporaryPaths = await temporaryFiles.allowedPaths(workspace!.agentId, path)
        const page = await workspacePage(workspace!.cwd, path, temporaryPaths)
        if (!page) return c.json({ error: 'ファイルが見つかりません' }, 404)
        return c.json({ url: previews.open(session!, workspace!, page.path) }, 200)
      },
    )
}
