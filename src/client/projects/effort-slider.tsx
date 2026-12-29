import type { ModelChoice } from './model-select'
import './effort-slider.css'

export function EffortSlider({ choice, saving }: { choice: ModelChoice; saving: boolean }) {
  const { effort, efforts, selectEffort } = choice
  if (!effort && !efforts.length) return null
  const index = efforts.indexOf(effort)
  return (
    <div class="effort-control">
      <div>
        エフォート <strong key={effort}>{effort ?? '未指定'}</strong>
      </div>
      {efforts.length > 1 && (
        <div class="effort-slider">
          <div class="effort-track" aria-hidden="true">
            <div
              data-max={index === efforts.length - 1 ? 'true' : 'false'}
              style={{ width: (index * 100) / (efforts.length - 1) + '%' }}
            >
              {effort && effort !== 'none' && effort !== 'minimal' && effort !== 'low' && (
                <span class="effort-stars" data-effort={effort} />
              )}
            </div>
            {efforts.map((e, i) => (
              <i key={e ?? ''} style={{ left: (i * 100) / (efforts.length - 1) + '%' }} />
            ))}
          </div>
          <input
            type="range"
            aria-valuetext={effort ?? '未指定'}
            min={0}
            max={efforts.length - 1}
            step={1}
            value={index}
            disabled={saving}
            onInput={(e) => {
              selectEffort(efforts[(e.target as HTMLInputElement).valueAsNumber])
            }}
          />
        </div>
      )}
    </div>
  )
}
