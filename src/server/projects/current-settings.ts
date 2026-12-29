import type { Catalog, CurrentSettings } from '../../shared/project'
import { isLaunchablePermissionMode } from '../providers/commands'
import type { parseModelInfo, ScreenSettings } from '../providers/model-info'
import { offersModel } from '../providers/models'
import type { Target } from './agents'

export function currentSettings(
  agent: Pick<Target, 'cli' | 'model' | 'effort' | 'permissionMode'>,
  info: ReturnType<typeof parseModelInfo>,
  screen: ScreenSettings | undefined,
  catalog: Catalog,
): CurrentSettings {
  const { cli } = agent
  const mode =
    cli === 'agy' && agent.permissionMode === 'bypass' ? 'bypass' : screen?.permissionMode
  const permissionRead = isLaunchablePermissionMode(cli, mode)
  const selected = screen?.selection ?? info
  const model = selected
    ? catalog[cli].find(
        ({ id, resolvedId, name }) =>
          id === selected.id ||
          resolvedId === selected.id ||
          (selected === info && name === info?.model),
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
    modelConfirmed: modelRead && !followsCliDefault && (cli === 'agy' || !!screen?.selection),
    permissionRead,
  }
}
