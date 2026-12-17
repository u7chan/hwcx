export const plainTextHint = '文章として送るときは、先頭に文字を足してください'

export function isSlashCommand(text: string) {
  return /^\s*\/[\w:-]+(?:\s|$)/.test(text)
}
