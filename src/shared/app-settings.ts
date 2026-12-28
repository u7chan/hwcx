export const usageDisplays = ['used', 'remaining', 'hidden'] as const
export type UsageDisplay = (typeof usageDisplays)[number]

export const standardCompactionWindows = [400_000, 700_000] as const
export type StandardCompactionWindow = (typeof standardCompactionWindows)[number]

export const postponedCompactionWindows = [700_000, 1_000_000] as const
export type PostponedCompactionWindow = (typeof postponedCompactionWindows)[number]

export const agyStandardCompactionWindows = [400_000, 512_000] as const

export const maxTitleLength = 30

export type AppSettings = {
  title: string
  usageDisplay: UsageDisplay
  showHostLoad: boolean
  showToolCalls: boolean
  autoInterrupt: boolean
  autoStartAgents: boolean
  standardCompactionWindow: StandardCompactionWindow
  postponedCompactionWindow: PostponedCompactionWindow
  agyStandardCompactionWindow: (typeof agyStandardCompactionWindows)[number]
  agyPostponedCompactionWindow: PostponedCompactionWindow
  offersClaudeInAgy: boolean
  splitDiff: boolean
  indentGuides: boolean
}

export const defaultAppSettings: AppSettings = {
  title: '',
  usageDisplay: 'remaining',
  showHostLoad: true,
  showToolCalls: true,
  autoInterrupt: false,
  autoStartAgents: false,
  standardCompactionWindow: 400_000,
  postponedCompactionWindow: 700_000,
  agyStandardCompactionWindow: 512_000,
  agyPostponedCompactionWindow: 700_000,
  offersClaudeInAgy: false,
  splitDiff: false,
  indentGuides: true,
}

export type LastChoices = Record<string, string>
