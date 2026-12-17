import type { Token } from './syntax'
import './highlighted.css'

export function highlighted(tokens: Token[]) {
  return tokens.map(({ text, kind }) =>
    kind ? <span class={'syntax-' + kind}>{text}</span> : text,
  )
}
