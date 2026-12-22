import type { DelegationTrigger } from '../../shared/delegation'
import { StrokeIcon, completedIconPath, pullRequestIconPath } from './stroke-icon'

export const triggerLabels: Record<DelegationTrigger, string> = {
  pullRequest: 'PR ができたら',
  completed: '完了したら',
}

const triggerIconPaths: Record<DelegationTrigger, string> = {
  pullRequest: pullRequestIconPath,
  completed: completedIconPath,
}

export function DelegationTriggerIcon({
  trigger,
  size = 16,
}: {
  trigger: DelegationTrigger
  size?: number
}) {
  return <StrokeIcon path={triggerIconPaths[trigger]} size={size} />
}
