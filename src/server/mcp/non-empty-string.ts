export function nonEmptyString(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : ''
}
