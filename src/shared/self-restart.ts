export type SelfRestartSettings = { command: string; projectId: string; afterPull: boolean }

export type RestartFailure = { message: string; errorTail: string }
