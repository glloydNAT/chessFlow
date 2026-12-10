import { Flame, Layers, SlidersHorizontal } from 'lucide-react';
import type { HeatmapOptions, HeatmapView } from '../types/chess';

interface HeatmapControlsProps {
  options: HeatmapOptions;
  onChange: (next: HeatmapOptions) => void;
}

const VIEW_TABS: Array<{ id: HeatmapView; label: string }> = [
  { id: 'net', label: 'Net Balance' },
  { id: 'white', label: 'White' },
  { id: 'black', label: 'Black' },
  { id: 'tension', label: 'Tension' },
];

export function HeatmapControls({ options, onChange }: HeatmapControlsProps) {
  const update = (patch: Partial<HeatmapOptions>) => onChange({ ...options, ...patch });

  const whiteSwatch = options.colorblindPalette ? '#0ea5e9' : '#38bdf8';
  const blackSwatch = options.colorblindPalette ? '#f97316' : '#f43f5e';

  return (
    <section className="panel">
      <div className="panel-header">
        <div className="panel-title-row">
          <Flame size={16} />
          <h2>Threat & Control Heatmap</h2>
        </div>
      </div>

      {/* Aggregation mode */}
      <div className="control-group">
        <label className="control-label">Cumulative Scope</label>
        <div className="segmented-control">
          <button
            type="button"
            className={options.aggregation === 'spatial' ? 'active' : ''}
            onClick={() => update({ aggregation: 'spatial' })}
          >
            Per-Ply Spatial
          </button>
          <button
            type="button"
            className={options.aggregation === 'temporal' ? 'active' : ''}
            onClick={() => update({ aggregation: 'temporal' })}
          >
            Temporal (Plies 0..N)
          </button>
        </div>
      </div>

      {/* Layer views */}
      <div className="control-group">
        <label className="control-label">
          <Layers size={13} /> Layer View
        </label>
        <div className="pill-grid">
          {VIEW_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              className={`pill-btn ${options.view === tab.id ? 'active' : ''}`}
              onClick={() => update({ view: tab.id })}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Color legend */}
      <div className="heatmap-legend">
        {options.view === 'net' && (
          <div className="legend-bar-row">
            <span style={{ color: blackSwatch }}>Black</span>
            <div
              className="legend-gradient"
              style={{
                background: `linear-gradient(90deg, ${blackSwatch}, transparent 50%, ${whiteSwatch})`,
              }}
            />
            <span style={{ color: whiteSwatch }}>White</span>
          </div>
        )}
        {options.view === 'white' && (
          <div className="legend-bar-row">
            <span>0</span>
            <div
              className="legend-gradient"
              style={{ background: `linear-gradient(90deg, transparent, ${whiteSwatch})` }}
            />
            <span style={{ color: whiteSwatch }}>White Max</span>
          </div>
        )}
        {options.view === 'black' && (
          <div className="legend-bar-row">
            <span>0</span>
            <div
              className="legend-gradient"
              style={{ background: `linear-gradient(90deg, transparent, ${blackSwatch})` }}
            />
            <span style={{ color: blackSwatch }}>Black Max</span>
          </div>
        )}
        {options.view === 'tension' && (
          <div className="legend-bar-row">
            <span>Calm</span>
            <div
              className="legend-gradient"
              style={{ background: 'linear-gradient(90deg, transparent, #f59e0b)' }}
            />
            <span style={{ color: '#f59e0b' }}>Contested</span>
          </div>
        )}
      </div>

      {/* Weighting & Opacity */}
      <div className="control-group">
        <label className="control-label">
          <SlidersHorizontal size={13} /> Piece Weighting
        </label>
        <div className="segmented-control">
          <button
            type="button"
            className={options.weighting === 'count' ? 'active' : ''}
            onClick={() => update({ weighting: 'count' })}
          >
            Count (+1)
          </button>
          <button
            type="button"
            className={options.weighting === 'value' ? 'active' : ''}
            onClick={() => update({ weighting: 'value' })}
          >
            Piece Value
          </button>
        </div>
      </div>

      <div className="slider-row">
        <div className="slider-label-row">
          <span>Heatmap Opacity</span>
          <span className="mono">{Math.round(options.opacity * 100)}%</span>
        </div>
        <input
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={options.opacity}
          onChange={(e) => update({ opacity: Number(e.target.value) })}
        />
      </div>

      {options.aggregation === 'temporal' && (
        <div className="slider-row">
          <div className="slider-label-row">
            <span>Temporal Decay (λ)</span>
            <span className="mono">
              {options.temporalDecay === 1 ? '1.00 (Sum)' : options.temporalDecay.toFixed(2)}
            </span>
          </div>
          <input
            type="range"
            min={0.6}
            max={1}
            step={0.05}
            value={options.temporalDecay}
            onChange={(e) => update({ temporalDecay: Number(e.target.value) })}
          />
        </div>
      )}

      <div className="toggle-grid">
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={options.includeXray}
            onChange={(e) => update({ includeXray: e.target.checked })}
          />
          <span>X-Ray Batteries</span>
        </label>
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={options.showNumbers}
            onChange={(e) => update({ showNumbers: e.target.checked })}
          />
          <span>Square Scores</span>
        </label>
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={options.colorblindPalette}
            onChange={(e) => update({ colorblindPalette: e.target.checked })}
          />
          <span>Blue / Orange</span>
        </label>
      </div>
    </section>
  );
}
