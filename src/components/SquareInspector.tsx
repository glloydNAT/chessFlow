import { Crosshair, Pin, PinOff } from 'lucide-react';
import type { SpatialHeatmapFrame, TemporalHeatmapFrame } from '../types/chess';

interface SquareInspectorProps {
  inspectedSquare: number | null;
  pinnedSquare: number | null;
  spatialFrame: SpatialHeatmapFrame;
  temporalFrame?: TemporalHeatmapFrame;
  onClearPin: () => void;
}

const PIECE_NAMES: Record<string, string> = {
  p: 'Pawn',
  n: 'Knight',
  b: 'Bishop',
  r: 'Rook',
  q: 'Queen',
  k: 'King',
};

export function SquareInspector({
  inspectedSquare,
  pinnedSquare,
  spatialFrame,
  temporalFrame,
  onClearPin,
}: SquareInspectorProps) {
  const activeIdx = pinnedSquare ?? inspectedSquare;
  const isPinned = pinnedSquare !== null;

  if (activeIdx === null) {
    return (
      <section className="panel inspector-panel">
        <div className="panel-header">
          <div className="panel-title-row">
            <Crosshair size={16} />
            <h2>Square Inspector</h2>
          </div>
        </div>
        <p className="muted-hint">
          Hover over any square to see piece-by-piece threat &amp; control rays. Right-click a
          square to pin/unpin it.
        </p>
      </section>
    );
  }

  const sp = spatialFrame.squares[activeIdx];
  const tp = temporalFrame?.squares[activeIdx];

  return (
    <section className="panel inspector-panel">
      <div className="panel-header">
        <div className="panel-title-row">
          <Crosshair size={16} />
          <h2>
            Square <span className="mono accent-text">{sp.square}</span>
          </h2>
        </div>
        {isPinned ? (
          <button type="button" className="icon-chip-btn" onClick={onClearPin} title="Unpin square">
            <PinOff size={13} /> Unpin
          </button>
        ) : (
          <span className="muted-tag">
            <Pin size={11} /> Right-click to pin
          </span>
        )}
      </div>

      <div className="inspector-stats">
        <div className="stat-box">
          <span className="stat-label">Ply White / Black</span>
          <span className="stat-value mono">
            {sp.whiteScore} / {sp.blackScore}
          </span>
        </div>
        <div className="stat-box">
          <span className="stat-label">Ply Net</span>
          <span className="stat-value mono">
            {sp.net > 0 ? `+${sp.net}` : sp.net}
          </span>
        </div>
        <div className="stat-box">
          <span className="stat-label">Ply Tension</span>
          <span className="stat-value mono">{sp.tension}</span>
        </div>
        {tp && (
          <div className="stat-box">
            <span className="stat-label">Cumulative W/B</span>
            <span className="stat-value mono">
              {tp.whiteScore.toFixed(1)} / {tp.blackScore.toFixed(1)}
            </span>
          </div>
        )}
      </div>

      {sp.contributors.length === 0 ? (
        <p className="muted-hint">No pieces currently attack or defend {sp.square}.</p>
      ) : (
        <ul className="contributor-list">
          {sp.contributors.map((c, i) => (
            <li key={`${c.from}-${i}`} className={`contrib-item side-${c.color}`}>
              <span className="contrib-side">{c.color === 'w' ? 'W' : 'B'}</span>
              <span className="contrib-piece">
                {PIECE_NAMES[c.piece]} <span className="mono">({c.from})</span>
              </span>
              <span className={`contrib-role role-${c.role}`}>
                {c.role}
                {c.isXray ? ' · X-ray' : ''}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
