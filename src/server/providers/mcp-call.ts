import type { Message } from '../conversation/history'

const builtinServer = 'hwcx'

export function mcpCallMessage(
  server: string,
  tool: string,
  args: unknown,
  timestampMs: number | null,
): Message | undefined {
  if (server === builtinServer) return
  return {
    role: 'command',
    text: typeof args === 'string' ? args : JSON.stringify(args ?? {}),
    mcpTool: { server, name: tool },
    ranBy: 'agent',
    output: '',
    timestampMs,
  }
}
