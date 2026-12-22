export const maxSystemPromptLength = 7000

export type SystemPromptSettings = { text: string; includeEnvironment: boolean }

export type SystemPromptOutdated = 'terminal' | 'conversation'
