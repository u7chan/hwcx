import type { Catalog, CurrentSettings } from '../../shared/project'
import { isLaunchablePermissionMode } from '../providers/commands'
import type { parseModelInfo } from '../providers/model-info'
import { offersModel } from '../providers/models'
import type { Target } from './agents'

export function currentSettings(
  agent: Pick<Target, 'cli' | 'model' | 'effort' | 'permissionMode'>,
  info: ReturnType<typeof parseModelInfo>,
  catalog: Catalog,
): CurrentSettings {
  const { cli } = agent
  const mode = cli === 'agy' && agent.permissionMode === 'bypass' ? 'bypass' : info?.permissionMode
  const permissionRead = isLaunchablePermissionMode(cli, mode)
  const model = info
    ? catalog[cli].find(
        ({ id, resolvedId, name }) =>
          id === info.id || resolvedId === info.id || name === info.model,
      )
    : undefined
  const mayBePlanningModel = cli === 'claude' && agent.model === 'haiku' && model?.id === 'sonnet'
  const modelRead =
    !!model && !mayBePlanningModel && offersModel(catalog, cli, model.id, info?.effort)
  const followsCliDefault = !agent.model && model?.isDefault
  const selection =
    modelRead && !followsCliDefault ? { model: model.id, effort: info?.effort } : agent
  return {
    model: selection.model,
    effort: selection.effort,
    permissionMode: permissionRead ? mode : agent.permissionMode,
    modelRead: modelRead && !followsCliDefault,
    permissionRead,
  }
}
