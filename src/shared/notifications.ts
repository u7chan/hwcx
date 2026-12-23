export const notificationKinds = ['attention', 'pullRequest', 'completed'] as const

export type NotificationKind = (typeof notificationKinds)[number]

export type PushTarget = { endpoint: string; keys: { p256dh: string; auth: string } }

export type PushRegistration = PushTarget & { mutedKinds?: NotificationKind[] }

export type PushMessage = { title: string; body: string; agentId: string; hash: string }

export const viewingReportIntervalMs = 10_000
