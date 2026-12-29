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
  const selected = info?.onScreen ?? info
  const model =
    info && selected
      ? catalog[cli].find(
          ({ id, resolvedId, name }) =>
            id === selected.id ||
            resolvedId === selected.id ||
            (selected === info && name === info.model),
        )
      : undefined
  const mayBePlanningModel = cli === 'claude' && agent.model === 'haiku' && model?.id === 'sonnet'
  const modelRead =
    !!model && !mayBePlanningModel && offersModel(catalog, cli, model.id, selected?.effort)
  const followsCliDefault = !agent.model && model?.isDefault
  const selection =
    modelRead && !followsCliDefault ? { model: model.id, effort: selected?.effort } : agent
  return {
    model: selection.model,
    effort: selection.effort,
    permissionMode: permissionRead ? mode : agent.permissionMode,
    modelConfirmed: modelRead && !followsCliDefault && (cli === 'agy' || !!info?.onScreen),
    permissionRead,
  }
}
