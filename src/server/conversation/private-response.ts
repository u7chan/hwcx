export const privateHeaders = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
}

export async function imageResponse(file: Bun.BunFile | null) {
  if (!file || !(await file.exists())) return null
  return new Response(file, { headers: privateHeaders })
}
