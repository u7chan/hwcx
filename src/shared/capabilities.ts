export type CapabilitySource =
  'project' | 'user' | 'hwcx' | 'plugin' | 'connector' | 'claude-ai' | 'builtin' | 'other'

export type CapabilityGroup = { source: CapabilitySource; plugin?: string; names: string[] }

export type Capabilities = { skills: CapabilityGroup[]; mcpServers: CapabilityGroup[] }
