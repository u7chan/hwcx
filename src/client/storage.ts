export function readStorage(key: string) {
  try {
    return localStorage.getItem('hwcx:' + key) ?? ''
  } catch {
    return ''
  }
}

export function writeStorage(key: string, value: string) {
  try {
    if (value) localStorage.setItem('hwcx:' + key, value)
    else localStorage.removeItem('hwcx:' + key)
  } catch {}
}
