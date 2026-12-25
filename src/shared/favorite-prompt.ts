export type FavoritePromptInput = { name: string; text: string }

export type FavoritePrompt = FavoritePromptInput & { id: string }

export const maxFavoritePromptNameLength = 40
export const maxFavoritePromptTextLength = 8000
