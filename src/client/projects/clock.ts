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
