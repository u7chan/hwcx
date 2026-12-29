const unsavedValues = new Map<string, string>()

export function readStorage(key: string) {
  const unsavedValue = unsavedValues.get(key)
  if (unsavedValue !== undefined) return unsavedValue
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
    unsavedValues.delete(key)
  } catch {
    unsavedValues.set(key, value)
  }
}
