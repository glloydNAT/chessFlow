import { Cpu, Play, Plug, Square, Wifi } from 'lucide-react';
import { formatEngineScore } from '../core/uciParser';
import type { EngineMode, EngineSource, EngineTelemetry } from '../types/chess';

interface EnginePanelProps {
  source: EngineSource;
  mode: EngineMode;
  telemetry: EngineTelemetry;
  bridgeUrl: string;
  bridgeBinaryPath: string;
  searchDepth: number;
  skillLevel: number;
  onChangeSource: (src: EngineSource) => void;
  onChangeMode: (mode: EngineMode) => void;
  onChangeBridgeUrl: (url: string) => void;
  onChangeBridgeBinaryPath: (path: string) => void;
  onReconnect: () => void;
  onChangeSearchDepth: (depth: number) => void;
  onChangeSkillLevel: (skill: number) => void;
}

const MODES: Array<{ id: EngineMode; label: string }> = [
  { id: 'analysis', label: 'Analyze' },
  { id: 'play-white', label: 'Play as White' },
  { id: 'play-black', label: 'Play as Black' },
  { id: 'idle', label: 'Off' },
];

export function EnginePanel({
  source,
  mode,
  telemetry,
  bridgeUrl,
  bridgeBinaryPath,
  searchDepth,
  skillLevel,
  onChangeSource,
  onChangeMode,
  onChangeBridgeUrl,
  onChangeBridgeBinaryPath,
  onReconnect,
  onChangeSearchDepth,
  onChangeSkillLevel,
}: EnginePanelProps) {
  return (
    <section className="panel engine-panel">
      <div className="panel-header">
        <div className="panel-title-row">
          <Cpu size={16} />
          <h2>Chess Engine (UCI)</h2>
        </div>
        <span className={`status-badge ${telemetry.ready ? 'ready' : 'offline'}`}>
          {telemetry.ready ? 'Ready' : 'Disconnected'}
        </span>
      </div>

      {/* Source switch: Stockfish WASM vs Local UCI Bridge */}
      <div className="control-group">
        <label className="control-label">Engine Backend</label>
        <div className="segmented-control">
          <button
            type="button"
            className={source === 'wasm' ? 'active' : ''}
            onClick={() => onChangeSource('wasm')}
          >
            Stockfish WASM
          </button>
          <button
            type="button"
            className={source === 'bridge' ? 'active' : ''}
            onClick={() => onChangeSource('bridge')}
          >
            Local UCI Bridge
          </button>
        </div>
      </div>

      {source === 'bridge' && (
        <div className="bridge-config">
          <label className="field-label">
            Bridge WebSocket URL
            <input
              type="text"
              className="text-input mono"
              value={bridgeUrl}
              onChange={(e) => onChangeBridgeUrl(e.target.value)}
              placeholder="ws://127.0.0.1:8765"
            />
          </label>
          <label className="field-label">
            UCI Binary Path
            <input
              type="text"
              className="text-input mono"
              value={bridgeBinaryPath}
              onChange={(e) => onChangeBridgeBinaryPath(e.target.value)}
              placeholder="/opt/homebrew/bin/stockfish"
            />
          </label>
          <div className="bridge-actions">
            <button type="button" className="btn-secondary btn-sm" onClick={onReconnect}>
              <Plug size={13} /> Connect Engine
            </button>
            <span className="muted-inline">Run `npm run bridge` locally</span>
          </div>
        </div>
      )}

      {/* Mode */}
      <div className="control-group">
        <label className="control-label">Engine Role</label>
        <div className="pill-grid">
          {MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              className={`pill-btn ${mode === m.id ? 'active' : ''}`}
              onClick={() => onChangeMode(m.id)}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>

      {/* Engine name + search controls */}
      <div className="engine-meta-row">
        <span className="engine-name" title={telemetry.engineName}>
          <Wifi size={12} /> {telemetry.engineName}
        </span>
        <span className="engine-run-state">
          {telemetry.running ? (
            <span className="running-pill">
              <Play size={10} /> Thinking
            </span>
          ) : (
            <span className="idle-pill">
              <Square size={10} /> Idle
            </span>
          )}
        </span>
      </div>

      <div className="slider-row">
        <div className="slider-label-row">
          <span>Search Depth</span>
          <span className="mono">Depth {searchDepth}</span>
        </div>
        <input
          type="range"
          min={6}
          max={22}
          step={1}
          value={searchDepth}
          onChange={(e) => onChangeSearchDepth(Number(e.target.value))}
        />
      </div>

      {(mode === 'play-white' || mode === 'play-black') && (
        <div className="slider-row">
          <div className="slider-label-row">
            <span>Engine Strength (Skill)</span>
            <span className="mono">{skillLevel} / 20</span>
          </div>
          <input
            type="range"
            min={0}
            max={20}
            step={1}
            value={skillLevel}
            onChange={(e) => onChangeSkillLevel(Number(e.target.value))}
          />
        </div>
      )}

      {telemetry.error && <div className="error-box">{telemetry.error}</div>}

      {/* PV Lines */}
      {mode !== 'idle' && (
        <div className="pv-list">
          {telemetry.lines.length === 0 ? (
            <p className="muted-hint">
              {telemetry.running ? 'Evaluating position...' : 'Awaiting evaluation.'}
            </p>
          ) : (
            telemetry.lines.map((line) => (
              <div key={line.multipv} className="pv-row">
                <span
                  className={`pv-score mono ${
                    line.score.value > 25
                      ? 'score-white'
                      : line.score.value < -25
                        ? 'score-black'
                        : 'score-even'
                  }`}
                >
                  {formatEngineScore(line.score)}
                </span>
                <span className="pv-depth mono">d{line.depth}</span>
                <span className="pv-moves mono">
                  {(line.pvSan && line.pvSan.length > 0 ? line.pvSan : line.pvUci).join(' ')}
                </span>
              </div>
            ))
          )}
        </div>
      )}
    </section>
  );
}
