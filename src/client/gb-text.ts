const bytesPerGb = 1024 ** 3

export function gbText(bytes: number) {
  return `${(bytes / bytesPerGb).toFixed(1)} GB`
}
