import { useState } from 'hono/jsx'
import type { Provider } from '../../shared/project'
import { SelectBox } from '../select-box'
import { readLastChoice, saveLastChoice } from '../settings/last-choices-store'
import { catalog, loadModels, offeredModels } from './models-store'
import { Spinner } from './status-icon'

export function useModelChoice(projectId: string, provider: Provider) {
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
    models,
    model,
    efforts,
    effort,
    selectModel: (value: string) => save(modelKey, value),
    selectEffort: (value: string) => save(effortKey, value),
  }
}

export function ModelSelect({
  choice,
  saving,
}: {
  choice: ReturnType<typeof useModelChoice>
  saving: boolean
}) {
  const { models, model, selectModel } = choice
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
            {models.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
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
