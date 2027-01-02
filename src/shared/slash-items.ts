export type SlashItemGroup = 'command' | 'skill' | 'builtin'

export type SlashItem = {
  name: string
  description: string
  insertText: string
  group: SlashItemGroup
}
