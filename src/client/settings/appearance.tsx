import { Spinner } from '../projects/status-icon'
import { StrokeIcon } from '../projects/stroke-icon'
import { ChoiceRow, SettingsGroup, SettingsLayout } from './settings-layout'
import { palette, palettes, setPalette, setTheme, theme, themes, type Palette } from './theme-store'
import { ThreeChoices } from './three-choices'
import './palette.css'

const themeIconPath =
  'M12 8a2.83 2.83 0 0 0 4 4 4 4 0 1 1-4-4M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41'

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

export function AppearancePage() {
  return (
    <SettingsLayout page="appearance" title="外観">
      <SettingsGroup>
        <ChoiceRow icon={themeIconPath} label="テーマ">
          <ThreeChoices value={theme.value} options={themes} onChange={setTheme} />
        </ChoiceRow>
      </SettingsGroup>
      <section class="settings-group">
        <h3>配色</h3>
        <div class="palette-choices">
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
