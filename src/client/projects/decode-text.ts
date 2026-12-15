const encodings = { 'utf-8': 'UTF-8', shift_jis: 'Shift_JIS' }

export function decodeText(bytes: ArrayBuffer) {
  for (const [label, encoding] of Object.entries(encodings))
    try {
      return { text: new TextDecoder(label, { fatal: true }).decode(bytes), encoding }
    } catch {}
  return { text: new TextDecoder().decode(bytes), encoding: '文字コード不明' }
}
