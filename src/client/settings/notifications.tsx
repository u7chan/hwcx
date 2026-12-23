import { notificationKinds, type NotificationKind } from '../../shared/notifications'
import { ToggleSwitch } from '../toggle-switch'
import {
  mutedKinds,
  notificationsOn,
  savingNotifications,
  setNotificationKind,
} from './notifications-store'
import { SettingsGroup, SettingsLabel, SettingsLayout, SettingsLink } from './settings-layout'
import { openSettingsPage } from './settings-page-store'

const kindsIconPath = 'M4 6h16M7 12h10M10 18h4'

const kindLabels: Record<NotificationKind, string> = {
  attention: '入力待ちとエラー',
  pullRequest: 'PR の作成と更新',
  completed: 'そのほかの完了',
}

function enabledKindsNote() {
  const enabled = notificationKinds.length - mutedKinds.value.length
  if (enabled === notificationKinds.length) return 'すべて'
  return enabled ? `${enabled}件` : 'なし'
}

export function NotificationKindsRow() {
  return (
    <SettingsLink
      icon={kindsIconPath}
      label="通知する内容"
      note={enabledKindsNote()}
      onOpen={() => openSettingsPage('notifications')}
    />
  )
}

export function NotificationKindsPage() {
  return (
    <SettingsLayout page="notifications" title="通知する内容">
      <SettingsGroup note="この端末だけの設定です。エージェントごとの通知は、それぞれの操作メニューで切り替えられます">
        {notificationKinds.map((kind) => (
          <ToggleSwitch
            key={kind}
            label={<SettingsLabel>{kindLabels[kind]}</SettingsLabel>}
            on={!mutedKinds.value.includes(kind)}
            disabled={!notificationsOn.value || savingNotifications.value}
            onChange={(on) => void setNotificationKind(kind, on)}
          />
        ))}
      </SettingsGroup>
    </SettingsLayout>
  )
}
