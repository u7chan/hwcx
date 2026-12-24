import type { ThreadSummary } from '../../server/conversation/threads'
import { ModeSwitch } from '../mode-switch'
import { Page } from '../page'
import {
  blocked,
  canListProjectThreads,
  canSwitchConversation,
  currentThread,
  sendMessage,
  showThreadsIn,
  stopped,
  takeOverThread,
  threads,
  threadScope,
} from './history-store'
import { leaveThreadList } from './navigation-store'
import { shortTokens } from './short-tokens'
import { Spinner } from './status-icon'
import { folderIconPath, pullRequestIconPath, StrokeIcon } from './stroke-icon'
import './thread-list.css'

const timeFormat = new Intl.DateTimeFormat('ja-JP', {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})
const dayFormat = new Intl.DateTimeFormat('ja-JP', {
  month: 'numeric',
  day: 'numeric',
  weekday: 'short',
})

function dayLabel(date: Date) {
  const today = new Date()
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1)
  if (date.toDateString() === today.toDateString()) return '今日'
  if (date.toDateString() === yesterday.toDateString()) return '昨日'
  return dayFormat.format(date)
}

function groupByDay(list: ThreadSummary[]) {
  const days: { label: string; threads: ThreadSummary[] }[] = []
  for (const thread of list) {
    const label = dayLabel(new Date(thread.updatedAt * 1000))
    const day = days.at(-1)
    if (day?.label === label) day.threads.push(thread)
    else days.push({ label, threads: [thread] })
  }
  return days
}

function switchNotice() {
  if (canSwitchConversation.value)
    return threadScope.value === 'project'
      ? '別の作業先の会話は、コピーしてこの作業先で続けます'
      : null
  if (stopped.value) return '起動すると、ほかの会話に切り替えられます'
  if (blocked.value) return '確認に答えると、ほかの会話に切り替えられます'
  return '処理が終わると、ほかの会話に切り替えられます'
}

function ThreadRow({ thread }: { thread: ThreadSummary }) {
  const prefix = currentThread.value
  const current = !!prefix && thread.id.startsWith(prefix)
  return (
    <button
      type="button"
      class="thread-row"
      aria-current={current ? 'true' : undefined}
      disabled={!current && !canSwitchConversation.value}
      onClick={() => {
        if (thread.otherWorktree) void takeOverThread(thread.id)
        else if (!current) void sendMessage('/resume ' + thread.id)
        leaveThreadList()
      }}
    >
      <span class="thread-title">
        {current && (
          <StrokeIcon
            size={18}
            path="M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM8 12.5l2.5 2.5L16 9.5"
          />
        )}
        {thread.title}
      </span>
      {thread.lastReply && <span class="thread-reply">{thread.lastReply}</span>}
      {thread.otherWorktree && (
        <span class="thread-origin">
          <span>
            <StrokeIcon path={folderIconPath} size={14} />
            {thread.otherWorktree}
          </span>
          {thread.pullRequest && (
            <span>
              <StrokeIcon path={pullRequestIconPath} size={14} />#{thread.pullRequest}
            </span>
          )}
        </span>
      )}
      <span class="thread-stats">
        <span>{timeFormat.format(thread.updatedAt * 1000)}</span>
        <span>{thread.turns} ターン</span>
        {thread.contextTokens !== null && <span>文脈 {shortTokens(thread.contextTokens)}</span>}
      </span>
    </button>
  )
}

function ThreadDays() {
  const list = threads.value
  if (list === null)
    return (
      <div class="thread-placeholder" role="status">
        <Spinner size={24} />
      </div>
    )
  if (typeof list === 'string')
    return (
      <div class="thread-placeholder" role="alert">
        {list}
      </div>
    )
  if (!list.length) return <div class="thread-placeholder">会話履歴はありません</div>
  const notice = switchNotice()
  return (
    <>
      {notice && <p class="thread-notice">{notice}</p>}
      {groupByDay(list).map((day) => (
        <section key={day.label} class="thread-day">
          <h3>{day.label}</h3>
          <div class="thread-card">
            {day.threads.map((thread) => (
              <ThreadRow key={thread.id} thread={thread} />
            ))}
          </div>
        </section>
      ))}
    </>
  )
}

export function ThreadListScreen() {
  return (
    <main class="page">
      <Page title="会話履歴" onBack={leaveThreadList}>
        {canListProjectThreads.value && (
          <ModeSwitch
            look="view-switch"
            value={threadScope.value}
            options={[
              ['worktree', 'この作業先'],
              ['project', 'プロジェクト全体'],
            ]}
            onChange={showThreadsIn}
          />
        )}
        <ThreadDays />
      </Page>
    </main>
  )
}
