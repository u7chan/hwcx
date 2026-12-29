import { useState } from 'hono/jsx'
import type { Agent, Model, Provider } from '../../shared/project'
import { SelectBox } from '../select-box'
import { readLastChoice, saveLastChoice } from '../settings/last-choices-store'
import { catalog, isClaudeInAgy, loadModels, offeredModels } from './models-store'
import { Spinner } from './status-icon'

export type ModelChoice = {
  provider: Provider
  models: Model[]
  model: Model | undefined
  efforts: (string | undefined)[]
  effort: string | undefined
  selectModel: (id: string) => void
  selectEffort: (effort: string | undefined) => void
}

export function useModelChoice(projectId: string, provider: Provider): ModelChoice {
  const [choices, setChoices] = useState<Record<string, string>>({})
  function save(key: string, value: string) {
    saveLastChoice(key, value)
    setChoices({ ...choices, [key]: value })
  }
  const modelKey = projectId + ':model:' + provider
  const modelId = choices[modelKey] ?? readLastChoice(modelKey)
  const models = offeredModels(provider)
  const model = models.find((m) => m.id === modelId) ?? models.find((m) => m.isDefault) ?? models[0]
  const effortKey = projectId + ':effort:' + provider + ':' + model?.id
  const level = choices[effortKey] ?? readLastChoice(effortKey)
  const efforts = model?.efforts ?? []
  const effort = efforts.includes(level) ? level : (model?.defaultEffort ?? efforts[0])
  return {
    provider,
    models,
    model,
    efforts,
    effort,
    selectModel: (value: string) => save(modelKey, value),
    selectEffort: (value) => value && save(effortKey, value),
  }
}

export function useAgentModelChoice({ provider, model: savedId = '', effort: savedEffort }: Agent) {
  const [modelId, setModelId] = useState(savedId)
  const [level, setLevel] = useState(savedEffort)
  const offered = offeredModels(provider)
  const saved = offered.find(({ id }) => id === savedId) ??
    catalog.value?.[provider].find(({ id }) => id === savedId) ?? {
      id: savedId,
      name: savedId || 'CLI の設定',
      efforts: savedEffort ? [savedEffort] : [],
      isDefault: false,
    }
  const models = offered.includes(saved) ? offered : [saved, ...offered]
  const model = models.find(({ id }) => id === modelId) ?? saved
  const savedEffortMissing =
    model === saved && model.efforts.length > 0 && !model.efforts.some((e) => e === savedEffort)
  const efforts = savedEffortMissing ? [savedEffort, ...model.efforts] : model.efforts
  const unchanged = modelId === savedId && level === savedEffort
  const effort =
    unchanged || efforts.some((e) => e === level) ? level : (model.defaultEffort ?? efforts[0])
  return {
    provider,
    models,
    model,
    efforts,
    effort,
    selectModel: setModelId,
    selectEffort: setLevel,
  }
}

function ModelOptions({ models }: { models: Model[] }) {
  return (
    <>
      {models.map(({ id, name }) => (
        <option key={id} value={id}>
          {name}
        </option>
      ))}
    </>
  )
}

export function ModelSelect({ choice, saving }: { choice: ModelChoice; saving: boolean }) {
  const { provider, models, model, selectModel } = choice
  const claudeModels = models.filter(({ id }) => isClaudeInAgy(provider, id))
  if (model)
    return (
      <label>
        モデル
        <SelectBox>
          <select
            disabled={saving}
            value={model.id}
            onChange={(event) => selectModel((event.target as HTMLSelectElement).value)}
          >
            {claudeModels.length ? (
              <>
                <optgroup label="Gemini">
                  <ModelOptions models={models.filter((m) => !claudeModels.includes(m))} />
                </optgroup>
                <optgroup label="Claude（別の利用枠）">
                  <ModelOptions models={claudeModels} />
                </optgroup>
              </>
            ) : (
              <ModelOptions models={models} />
            )}
          </select>
        </SelectBox>
      </label>
    )
  if (catalog.value === undefined)
    return (
      <small>
        <Spinner />
      </small>
    )
  return (
    <>
      <small>モデル一覧を取得できないため、CLI の設定を使います</small>
      {catalog.value === null && (
        <button type="button" onClick={loadModels}>
          モデルを再取得
        </button>
      )}
    </>
  )
}
