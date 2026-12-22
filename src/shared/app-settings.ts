export const usageDisplays = ['used', 'remaining', 'hidden'] as const
export type UsageDisplay = (typeof usageDisplays)[number]

export const maxTitleLength = 30

export type AppSettings = {
  title: string
  usageDisplay: UsageDisplay
  showHostLoad: boolean
  showToolCalls: boolean
  autoInterrupt: boolean
  autoStartAgents: boolean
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
  splitDiff: false,
  indentGuides: true,
}

export type LastChoices = Record<string, string>
