export function unwrapPastedContent(text: string) {
  const raw = text.trim().replaceAll('\r\n', '\n')
  return (
    /^<pasted_content id="([^"]+)">\s*([\s\S]*)\n<\/pasted_content id="\1">$/
      .exec(raw)?.[2]
      ?.trim() ?? raw
  )
}
