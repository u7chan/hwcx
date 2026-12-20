const clock = new Intl.DateTimeFormat('ja-JP', {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

export function formatClock(timeMs: number) {
  return clock.format(timeMs)
}

export function formatFinishedTime(finishedMs: number, nowMs = Date.now()) {
  const finished = new Date(finishedMs)
  if (finished.toDateString() === new Date(nowMs).toDateString()) return formatClock(finishedMs)
  return `${finished.getMonth() + 1}/${finished.getDate()}`
}

const dateTime = new Intl.DateTimeFormat('ja-JP', { dateStyle: 'medium', timeStyle: 'short' })

export function formatDateTime(timeMs: number) {
  return dateTime.format(timeMs)
}

const shortDate = new Intl.DateTimeFormat('ja-JP', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

export function formatUpdatedDate(timeMs?: number, nowMs = Date.now()) {
  if (!timeMs) return 'コミットなし'
  const date = new Date(timeMs)
  if (date.toDateString() === new Date(nowMs).toDateString()) return `今日 ${formatClock(timeMs)}`
  return shortDate.format(timeMs)
}

export function formatScheduledDay(dueAtMs: number, nowMs = Date.now()) {
  return new Date(dueAtMs).toDateString() === new Date(nowMs).toDateString() ? '今日' : '明日'
}
