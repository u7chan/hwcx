import { useRef, useState } from 'hono/jsx'
import { defaultBranchName } from '../../shared/project'
import type { Project } from '../../shared/project'
import { githubRepositoryUrl } from '../../shared/remote'
import { showMessage } from '../dialog-store'
import { openProjectEnvironment } from '../environment/environment-store'
import { BranchIcon, BranchName, currentBranch } from './branch'
import { CopyIcon, copyText } from './copy-button'
import { openFavoritePaths } from './favorite-paths-store'
import { openFavoritePrompts } from './favorite-prompts-store'
import { openWorktreeFiles } from './file-preview-store'
import { openGitCleanup } from './git-cleanup-store'
import { clearPullResult, gitStates, updateGit } from './git-store'
import { GitHubIcon } from './github-icon'
import { OptionsMenu, SlidSubmenu, Submenu } from './options-menu'
import { ProviderIcon } from './provider-icons'
import { slideMenu } from './slide-menu'
import { unregisterProject } from './projects-store'
import { Spinner } from './status-icon'
import {
  StrokeIcon,
  externalLinkIconPath,
  favoriteIconPath,
  fetchIconPath,
  fileIconPath,
  folderIconPath,
  keyIconPath,
  promptIconPath,
  pullIconPath,
  switchIconPath,
  trashIconPath,
} from './stroke-icon'

const branchIconPath =
  'M6 3v12M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM18 9a9 9 0 0 1-9 9'

const githubPages = [
  {
    path: '',
    label: 'リポジトリ',
    icon: 'M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20',
  },
  {
    path: '/issues',
    label: 'Issue 一覧',
    icon: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM13 12a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z',
  },
  {
    path: '/pulls',
    label: 'PR 一覧',
    icon: 'M9 6a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM21 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM13 6h3a2 2 0 0 1 2 2v7M6 9v12',
  },
  {
    path: '/actions',
    label: 'Actions',
    icon: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM10 8l6 4-6 4Z',
  },
]

function unregisterConfirmation(projectName: string) {
  const typeable = projectName.trim() && !/[\r\n]/.test(projectName)
  return typeable
    ? {
        label: `確認のため、プロジェクト名「${projectName}」を入力してください`,
        value: projectName,
      }
    : { label: '確認のため、「登録解除」と入力してください', value: '登録解除' }
}

function GitMenuItems({ project }: { project: Project }) {
  const state = gitStates.value[project.id]
  const branch = state?.defaultBranch ?? defaultBranchName(project)
  const sync = state?.defaultSync
  const treeId = state?.branches?.find((item) => item.branch === branch)?.id
  const tree = project.worktrees.find((item) => item.id === treeId)
  const main = project.worktrees.find((item) => item.id === 'main')
  const pullBlocker = !state?.branches
    ? ''
    : !sync
      ? '追跡先なし'
      : sync.gone
        ? '参照なし'
        : !tree?.available
          ? tree || !main?.available
            ? '作業先なし'
            : '未切り替え'
          : ''
  return (
    <>
      <button
        type="button"
        disabled={!!state?.busy}
        onClick={() => void updateGit(project.id, 'fetch')}
      >
        <StrokeIcon path={fetchIconPath} />
        Fetch
        <span class="menu-note">
          {state?.busy === 'auto' ||
          state?.busy === 'fetch' ||
          state?.busy === 'fetchAfterRemoval' ? (
            <Spinner />
          ) : (
            state?.error && <span class="git-behind">!</span>
          )}
        </span>
      </button>
      <button
        type="button"
        disabled={!!state?.busy || !!pullBlocker || !tree}
        onClick={() => tree && branch && void updateGit(project.id, 'pull', { ...tree, branch })}
      >
        <StrokeIcon path={pullIconPath} />
        Pull
        <span class="menu-branch">{branch}</span>
        <span class="menu-note">
          {state?.busy === 'pull' ? (
            <Spinner />
          ) : (
            pullBlocker ||
            (sync?.behind ? (
              <span class="git-behind">↓{sync.behind}</span>
            ) : (
              state?.justPulled && '最新'
            ))
          )}
        </span>
      </button>
    </>
  )
}

function SwitchMenuItem({ project }: { project: Project }) {
  const state = gitStates.value[project.id]
  const branch = state?.defaultBranch ?? defaultBranchName(project)
  const mainBranch = state?.branches?.find((item) => item.id === 'main')?.branch
  const main = project.worktrees.find((tree) => tree.id === 'main')
  const blocker = !mainBranch
    ? ''
    : mainBranch === branch
      ? '切り替え済み'
      : project.agents.some((agent) => agent.worktreeId === 'main')
        ? 'エージェントあり'
        : !main?.available
          ? '作業先なし'
          : state?.branches?.some((item) => item.id !== 'main' && item.branch === branch)
            ? '他で使用中'
            : state?.mainDirty
              ? '未コミットあり'
              : ''
  return (
    <button
      type="button"
      disabled={!!state?.busy || !mainBranch || !!blocker}
      onClick={() =>
        main && mainBranch && void updateGit(project.id, 'switch', { ...main, branch: mainBranch })
      }
    >
      <StrokeIcon path={switchIconPath} />
      Switch
      <span class="menu-branch">{branch}</span>
      <span class="menu-note">{state?.busy === 'switch' ? <Spinner /> : blocker}</span>
    </button>
  )
}

function BranchMenuNote({ projectId }: { projectId: string }) {
  const state = gitStates.value[projectId]
  if (state?.busy) return <Spinner />
  if (state?.error || state?.defaultSync?.gone) return <span class="git-behind">!</span>
  const behind = state?.defaultSync?.behind
  return behind ? <span class="git-behind">↓{behind}</span> : null
}

export function ProjectMenu({ project }: { project: Project }) {
  const { repository } = project
  const [removing, setRemoving] = useState(false)
  const [copied, setCopied] = useState(false)
  const [submenu, setSubmenu] = useState<'github' | 'worktrees' | 'branches' | 'favorites' | null>(
    null,
  )
  const menu = useRef<HTMLDivElement>(null)
  const projectPath = repository.kind === 'local' ? repository.path : project.worktrees[0]?.path
  const github = repository.kind === 'remote' ? githubRepositoryUrl(repository.url) : undefined
  const hasRemote = gitStates.value[project.id]?.hasRemote !== false
  const viewableTrees = project.worktrees.filter((tree) => tree.available)
  const providersIn = (worktreeId: string) => [
    ...new Set(
      project.agents
        .filter((agent) => agent.worktreeId === worktreeId)
        .map((agent) => agent.provider),
    ),
  ]
  const rows = Math.max(
    6 + (github ? 1 : 0),
    3 + (hasRemote ? 2 : 0),
    viewableTrees.length + 1,
    github ? githubPages.length + 2 : 0,
  )
  const backToParent = () => slideMenu(menu.current!, 'parent', () => setSubmenu(null))
  const copyAndClose = async (text: string, event: Event) => {
    if (!(await copyText(text, event.currentTarget as HTMLButtonElement)))
      return showMessage('コピーできませんでした')
    setCopied(true)
    setTimeout(() => {
      menu.current?.hidePopover()
      setCopied(false)
    }, 700)
  }
  const openFiles = (worktreeId: string) => {
    menu.current?.hidePopover()
    openWorktreeFiles({ projectId: project.id, worktreeId })
  }
  const submenus = {
    worktrees: {
      label: 'ファイル',
      items: (
        <>
          {viewableTrees.map((tree) => (
            <button
              key={tree.id}
              type="button"
              class="worktree-choice"
              onClick={() => openFiles(tree.id)}
            >
              <BranchIcon worktreeId={tree.id} />
              <BranchName branch={currentBranch(project.id, tree.id, tree.branch)} />
              <span class="menu-note">
                {providersIn(tree.id).map((provider) => (
                  <ProviderIcon key={provider} id={provider} />
                ))}
              </span>
            </button>
          ))}
        </>
      ),
    },
    github: {
      label: 'GitHub',
      items: github && (
        <>
          {githubPages.map((page) => (
            <a
              key={page.path}
              href={github + page.path}
              target="_blank"
              rel="noreferrer"
              onClick={() => menu.current?.hidePopover()}
            >
              <StrokeIcon path={page.icon} />
              {page.label}
              <span class="external-mark">
                <StrokeIcon path={externalLinkIconPath} size={16} />
              </span>
            </a>
          ))}
          {repository.kind === 'remote' && (
            <button type="button" onClick={(event) => void copyAndClose(repository.url, event)}>
              <CopyIcon copied={copied} />
              {copied ? 'コピーしました' : 'URL をコピー'}
            </button>
          )}
        </>
      ),
    },
    favorites: {
      label: 'お気に入り',
      items: (
        <>
          <button
            type="button"
            onClick={() => {
              menu.current?.hidePopover()
              openFavoritePaths(project)
            }}
          >
            <StrokeIcon path={folderIconPath} />
            パス
          </button>
          <button
            type="button"
            onClick={() => {
              menu.current?.hidePopover()
              openFavoritePrompts(project)
            }}
          >
            <StrokeIcon path={promptIconPath} />
            プロンプト
          </button>
        </>
      ),
    },
    branches: {
      label: 'ブランチ',
      items: (
        <>
          {hasRemote && <GitMenuItems project={project} />}
          <SwitchMenuItem project={project} />
          <button
            type="button"
            disabled={!project.worktrees.length}
            onClick={() => {
              menu.current?.hidePopover()
              openGitCleanup(project)
            }}
          >
            <StrokeIcon path={trashIconPath} />
            ブランチを整理
          </button>
        </>
      ),
    },
  }
  const slideTo = (name: keyof typeof submenus) =>
    slideMenu(menu.current!, 'submenu', () => setSubmenu(name))
  return (
    <OptionsMenu
      triggerClass="project-action agent-options"
      menuHeight={rows * 44 + 24}
      menuRef={menu}
      onOpen={() => {
        setSubmenu(null)
        clearPullResult(project.id)
        if (!gitStates.value[project.id]) void updateGit(project.id, 'auto')
      }}
    >
      {submenu ? (
        <SlidSubmenu label={submenus[submenu].label} onBack={backToParent}>
          {submenus[submenu].items}
        </SlidSubmenu>
      ) : (
        <>
          {viewableTrees.length > 1 ? (
            <Submenu
              icon={<StrokeIcon path={fileIconPath} />}
              label={submenus.worktrees.label}
              onSlide={() => slideTo('worktrees')}
            >
              {submenus.worktrees.items}
            </Submenu>
          ) : (
            <button
              type="button"
              disabled={!viewableTrees.length}
              onClick={() => openFiles(viewableTrees[0]!.id)}
            >
              <StrokeIcon path={fileIconPath} />
              ファイル
            </button>
          )}
          {github && (
            <Submenu
              icon={<GitHubIcon />}
              label={submenus.github.label}
              onSlide={() => slideTo('github')}
            >
              {submenus.github.items}
            </Submenu>
          )}
          <Submenu
            icon={<StrokeIcon path={branchIconPath} />}
            label={submenus.branches.label}
            note={<BranchMenuNote projectId={project.id} />}
            onSlide={() => slideTo('branches')}
          >
            {submenus.branches.items}
          </Submenu>
          <Submenu
            icon={<StrokeIcon path={favoriteIconPath} />}
            label={submenus.favorites.label}
            onSlide={() => slideTo('favorites')}
          >
            {submenus.favorites.items}
          </Submenu>
          <button
            type="button"
            onClick={() => {
              menu.current?.hidePopover()
              openProjectEnvironment(project)
            }}
          >
            <StrokeIcon path={keyIconPath} />
            環境変数
          </button>
          <button
            type="button"
            disabled={!projectPath}
            onClick={(event) => projectPath && void copyAndClose(projectPath, event)}
          >
            <CopyIcon copied={copied} />
            {copied ? 'コピーしました' : 'パスをコピー'}
          </button>
          <button
            type="button"
            class="danger"
            disabled={removing}
            onClick={() => {
              menu.current?.hidePopover()
              showMessage(`「${project.name}」の登録を解除しますか？`, {
                description:
                  'リポジトリと作業ファイルは残ります。このプロジェクトの環境変数は削除されます',
                label: '解除する',
                requiredText: unregisterConfirmation(project.name),
                onConfirm: async () => {
                  setRemoving(true)
                  const error = await unregisterProject(project.id)
                  setRemoving(false)
                  if (error) showMessage(error)
                },
              })
            }}
          >
            <StrokeIcon path="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2ZM9 14h6" />
            登録を解除
          </button>
        </>
      )}
    </OptionsMenu>
  )
}
