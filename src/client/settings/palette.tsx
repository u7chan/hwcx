import { useState } from 'hono/jsx'
import { ModeSwitch } from '../mode-switch'
import { Spinner } from '../projects/status-icon'
import { StrokeIcon } from '../projects/stroke-icon'
import { SettingsGroup, SettingsLayout } from './settings-layout'
import { palette, palettes, setPalette, shownBrightness, type Palette } from './theme-store'

function PalettePreview({ of }: { of: Palette }) {
  return (
    <span class="palette-preview" data-palette={of} aria-hidden="true">
      <span class="palette-preview-header">
        hwcx
        <span class="palette-preview-status">
          <Spinner size={10} />
          作業中
        </span>
      </span>
      <span class="palette-preview-request">テストを直して</span>
      <span>原因を直しました</span>
      <code>
        <span class="syntax-keyword">const</span> <span class="syntax-function">send</span> = ()
        =&gt;
        {'\n  '}
        <span class="syntax-string">'こんにちは'</span>
      </code>
      <code class="palette-preview-diff">
        <span class="syntax-deleted">- retry: 0</span>
        <span class="syntax-inserted">+ retry: 3</span>
      </code>
      <span class="palette-preview-composer">メッセージを入力</span>
    </span>
  )
}

export function PalettePage() {
  const [previewBrightness, setPreviewBrightness] = useState(shownBrightness)
  return (
    <SettingsLayout page="palette" title="配色">
      <SettingsGroup title="プレビュー">
        <div class="settings-row palette-brightness">
          <ModeSwitch
            value={previewBrightness}
            options={[
              ['light', 'ライト'],
              ['dark', 'ダーク'],
            ]}
            onChange={setPreviewBrightness}
          />
        </div>
      </SettingsGroup>
      <section class="settings-group">
        <h3>配色</h3>
        <div class="palette-choices" data-preview-brightness={previewBrightness}>
          {palettes.map(([option, label]) => (
            <button
              type="button"
              key={option}
              aria-pressed={palette.value === option ? 'true' : 'false'}
              onClick={() => setPalette(option)}
            >
              <PalettePreview of={option} />
              <span class="palette-name">
                {label}
                <span class="palette-check">
                  <StrokeIcon path="M5 12l5 5 9-10" size={14} />
                </span>
              </span>
            </button>
          ))}
        </div>
      </section>
    </SettingsLayout>
  )
}
