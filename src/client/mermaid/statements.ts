export function statements(text: string) {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('%%'))
}

export const stylingStatement = /^(?:classDef|class|style|linkStyle|click)\s/
