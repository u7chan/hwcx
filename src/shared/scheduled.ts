export type ScheduledMessage = { text: string; dueAtMs: number; failure?: string }

export const maxScheduleAheadMs = 24 * 60 * 60_000
