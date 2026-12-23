import { signal } from 'hono/jsx/signal'
import {
  notificationKinds,
  viewingReportIntervalMs,
  type NotificationKind,
  type PushTarget,
} from '../../shared/notifications'
import { api } from '../api'
import { showMessage } from '../dialog-store'
import { pageVisible } from '../projects/agent-status-store'
import { navigate } from '../projects/navigation-store'
import { selectedAgentId } from '../projects/projects-store'
import { readStorage, writeStorage } from '../storage'

export const canReceiveNotifications =
  'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

export const notificationsOn = signal<boolean | null>(null)
export const savingNotifications = signal(false)

const savedMutedKinds = readStorage('muted-notifications').split(',')
export const mutedKinds = signal<readonly NotificationKind[]>(
  notificationKinds.filter((kind) => savedMutedKinds.includes(kind)),
)

async function saveSubscription(subscription: PushSubscription) {
  const response = await api.notifications.subscription.$put({
    json: { ...(subscription.toJSON() as PushTarget), mutedKinds: [...mutedKinds.value] },
  })
  return response.ok
}

export async function loadNotifications() {
  if (!canReceiveNotifications) return
  navigator.serviceWorker.addEventListener('message', ({ data }) => navigate(data.hash, 'GUI'))
  const { pushManager } = await navigator.serviceWorker.ready
  try {
    const subscription = await pushManager.getSubscription()
    notificationsOn.value = !!subscription && (await saveSubscription(subscription))
  } catch {
    notificationsOn.value = false
  }
}

async function subscribe() {
  if ((await Notification.requestPermission()) !== 'granted') {
    showMessage('通知が許可されていません。端末かブラウザの設定で許可してください')
    return false
  }
  const { pushManager } = await navigator.serviceWorker.ready
  const { publicKey } = await (await api.notifications.key.$get()).json()
  const subscription = await pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: publicKey,
  })
  if (await saveSubscription(subscription)) return true
  await subscription.unsubscribe()
  throw new Error()
}

async function unsubscribe() {
  const { pushManager } = await navigator.serviceWorker.ready
  await (await pushManager.getSubscription())?.unsubscribe()
  await api.notifications.subscription.$delete()
  return false
}

export async function setNotifications(enabled: boolean) {
  if (savingNotifications.value) return
  savingNotifications.value = true
  try {
    notificationsOn.value = enabled ? await subscribe() : await unsubscribe()
  } catch {
    showMessage('通知の設定を変更できませんでした')
  }
  savingNotifications.value = false
}

export async function setNotificationKind(kind: NotificationKind, enabled: boolean) {
  if (savingNotifications.value) return
  savingNotifications.value = true
  const previous = mutedKinds.value
  const others = previous.filter((muted) => muted !== kind)
  mutedKinds.value = enabled ? others : [...others, kind]
  try {
    const { pushManager } = await navigator.serviceWorker.ready
    const subscription = await pushManager.getSubscription()
    if (!subscription || !(await saveSubscription(subscription))) throw new Error()
    writeStorage('muted-notifications', mutedKinds.value.join(','))
  } catch {
    mutedKinds.value = previous
    showMessage('通知の設定を変更できませんでした')
  }
  savingNotifications.value = false
}

export function reportViewedAgent() {
  const agentId = selectedAgentId.value
  if (!notificationsOn.value || !pageVisible.value || !agentId) return
  const report = (viewing: boolean) =>
    void api.notifications.viewing
      .$post({ json: { agentId, viewing } }, { init: { keepalive: true } })
      .catch(() => {})
  report(true)
  const timer = setInterval(() => report(true), viewingReportIntervalMs)
  return () => {
    clearInterval(timer)
    report(false)
  }
}
