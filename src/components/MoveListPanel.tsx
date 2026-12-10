import {
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  FolderOpen,
  Pause,
  Play,
  RotateCcw,
} from 'lucide-react';
import { useEffect, useRef } from 'react';
import type { PgnGameRecord, SpatialHeatmapFrame } from '../types/chess';

interface MoveListPanelProps {
  games: PgnGameRecord[];
  activeGameIndex: number;
  activeGame: PgnGameRecord;
  currentPly: number;
  isBranched: boolean;
  isAutoPlaying: boolean;
  autoPlayMs: number;
  spatialFrames: SpatialHeatmapFrame[];
  onSelectGame: (idx: number) => void;
  onJumpToPly: (ply: number) => void;
  onToggleAutoPlay: () => void;
  onChangeAutoPlayMs: (ms: number) => void;
  onResetBranch: () => void;
  onOpenPgnModal: () => void;
}

export function MoveListPanel({
  games,
  activeGameIndex,
  activeGame,
  currentPly,
  isBranched,
  isAutoPlaying,
  autoPlayMs,
  spatialFrames,
  onSelectGame,
  onJumpToPly,
  onToggleAutoPlay,
  onChangeAutoPlayMs,
  onResetBranch,
  onOpenPgnModal,
}: MoveListPanelProps) {
  const activeMoveRef = useRef<HTMLButtonElement | null>(null);
  const maxPly = activeGame.plies.length - 1;
  const activeNode = activeGame.plies[currentPly];

  useEffect(() => {
    activeMoveRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [currentPly]);

  // Group plies 1..N into full-move rows
  const moveRows: Array<{
    moveNumber: number;
    white?: (typeof activeGame.plies)[number];
    black?: (typeof activeGame.plies)[number];
  }> = [];

  for (let i = 1; i < activeGame.plies.length; i++) {
    const node = activeGame.plies[i];
    if (node.isWhiteMove) {
      moveRows.push({ moveNumber: node.moveNumber, white: node });
    } else {
      const last = moveRows[moveRows.length - 1];
      if (last && last.moveNumber === node.moveNumber && !last.black) {
        last.black = node;
      } else {
        moveRows.push({ moveNumber: node.moveNumber, black: node });
      }
    }
  }

  // Build SVG sparkline points for net control balance & tension across all plies
  const sparkPoints = (() => {
    if (spatialFrames.length <= 1) return { netPath: '', tensionPath: '' };
    const w = 300;
    const h = 48;
    const maxAbsNet = Math.max(
      12,
      ...spatialFrames.map((f) => Math.abs(f.netBalance)),
    );
    const maxTension = Math.max(8, ...spatialFrames.map((f) => f.totalTension));

    const netCoords = spatialFrames.map((f, idx) => {
      const x = (idx / (spatialFrames.length - 1)) * w;
      const y = h / 2 - (f.netBalance / maxAbsNet) * (h * 0.42);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });

    const tensionCoords = spatialFrames.map((f, idx) => {
      const x = (idx / (spatialFrames.length - 1)) * w;
      const y = h - (f.totalTension / maxTension) * (h * 0.85);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });

    return {
      netPath: `M ${netCoords.join(' L ')}`,
      tensionPath: `M ${tensionCoords.join(' L ')}`,
    };
  })();

  const cursorX = maxPly > 0 ? (currentPly / maxPly) * 300 : 0;

  return (
    <section className="panel move-panel">
      <div className="panel-header">
        <div className="panel-title-row">
          <h2>Game &amp; PGN Timeline</h2>
        </div>
        <button type="button" className="btn-secondary btn-sm" onClick={onOpenPgnModal}>
          <FolderOpen size={14} /> Load PGN
        </button>
      </div>

      {/* Multi-game selector if PGN has multiple games */}
      {games.length > 1 && (
        <div className="control-group">
          <select
            className="select-input"
            value={activeGameIndex}
            onChange={(e) => onSelectGame(Number(e.target.value))}
          >
            {games.map((g, idx) => (
              <option key={g.id} value={idx}>
                {idx + 1}. {g.title}
              </option>
            ))}
          </select>
        </div>
      )}

      {/* Game headers */}
      <div className="game-meta">
        <div className="game-players">
          <span className="player-tag white-tag">{activeGame.headers.White || 'White'}</span>
          <span className="vs-sep">vs</span>
          <span className="player-tag black-tag">{activeGame.headers.Black || 'Black'}</span>
        </div>
        <div className="game-submeta">
          <span>{activeGame.headers.Event || 'Interactive Session'}</span>
          {activeGame.headers.Result && (
            <span className="mono result-pill">{activeGame.headers.Result}</span>
          )}
        </div>
      </div>

      {isBranched && (
        <div className="branch-banner">
          <span>Playing live variation branch</span>
          <button type="button" className="btn-link" onClick={onResetBranch}>
            <RotateCcw size={12} /> Restore PGN
          </button>
        </div>
      )}

      {/* Control / Tension Sparkline */}
      <div className="sparkline-card">
        <div className="sparkline-header">
          <span>Per-Ply Control &amp; Tension</span>
          <span className="mono">
            Ply {currentPly}/{maxPly}
          </span>
        </div>
        <svg
          className="sparkline-svg"
          viewBox="0 0 300 48"
          preserveAspectRatio="none"
          onClick={(e) => {
            if (maxPly === 0) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
            onJumpToPly(Math.round(ratio * maxPly));
          }}
        >
          <line x1="0" y1="24" x2="300" y2="24" stroke="rgba(148,163,184,0.22)" strokeWidth="1" />
          {sparkPoints.tensionPath && (
            <path
              d={sparkPoints.tensionPath}
              fill="none"
              stroke="rgba(245, 158, 11, 0.55)"
              strokeWidth="1.4"
            />
          )}
          {sparkPoints.netPath && (
            <path
              d={sparkPoints.netPath}
              fill="none"
              stroke="rgba(56, 189, 248, 0.9)"
              strokeWidth="1.7"
            />
          )}
          <line
            x1={cursorX}
            y1="0"
            x2={cursorX}
            y2="48"
            stroke="#f8fafc"
            strokeWidth="1.5"
            strokeDasharray="2 2"
          />
        </svg>
      </div>

      {/* Ply Scrubber & Transport */}
      <div className="transport-block">
        <input
          type="range"
          min={0}
          max={maxPly}
          value={currentPly}
          onChange={(e) => onJumpToPly(Number(e.target.value))}
          aria-label="Ply scrubber"
        />
        <div className="transport-buttons">
          <button
            type="button"
            className="icon-btn"
            onClick={() => onJumpToPly(0)}
            disabled={currentPly === 0}
            title="Start (Home)"
          >
            <ChevronsLeft size={16} />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => onJumpToPly(Math.max(0, currentPly - 1))}
            disabled={currentPly === 0}
            title="Previous ply (←)"
          >
            <ChevronLeft size={16} />
          </button>
          <button
            type="button"
            className={`icon-btn play-btn ${isAutoPlaying ? 'active' : ''}`}
            onClick={onToggleAutoPlay}
            disabled={maxPly === 0}
            title="Auto-step (Space)"
          >
            {isAutoPlaying ? <Pause size={16} /> : <Play size={16} />}
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => onJumpToPly(Math.min(maxPly, currentPly + 1))}
            disabled={currentPly >= maxPly}
            title="Next ply (→)"
          >
            <ChevronRight size={16} />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => onJumpToPly(maxPly)}
            disabled={currentPly >= maxPly}
            title="End (End)"
          >
            <ChevronsRight size={16} />
          </button>
          <select
            className="speed-select"
            value={autoPlayMs}
            onChange={(e) => onChangeAutoPlayMs(Number(e.target.value))}
            title="Auto-step speed"
          >
            <option value={1400}>0.7x</option>
            <option value={900}>1x</option>
            <option value={450}>2x</option>
            <option value={220}>4x</option>
          </select>
        </div>
      </div>

      {/* Move List */}
      <div className="move-list-scroll">
        {moveRows.length === 0 ? (
          <p className="muted-hint">Make a move on the board or load a PGN file to step through plies.</p>
        ) : (
          <div className="move-table">
            {moveRows.map((row) => (
              <div key={`${row.moveNumber}-${row.white?.ply ?? row.black?.ply}`} className="move-row">
                <span className="move-num mono">{row.moveNumber}.</span>
                {row.white ? (
                  <button
                    ref={currentPly === row.white.ply ? activeMoveRef : null}
                    type="button"
                    className={`move-cell ${currentPly === row.white.ply ? 'active' : ''}`}
                    onClick={() => onJumpToPly(row.white!.ply)}
                  >
                    {row.white.san}
                  </button>
                ) : (
                  <span className="move-cell empty">...</span>
                )}
                {row.black ? (
                  <button
                    ref={currentPly === row.black.ply ? activeMoveRef : null}
                    type="button"
                    className={`move-cell ${currentPly === row.black.ply ? 'active' : ''}`}
                    onClick={() => onJumpToPly(row.black!.ply)}
                  >
                    {row.black.san}
                  </button>
                ) : (
                  <span className="move-cell empty" />
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {activeNode.comment && (
        <div className="pgn-comment">
          <strong>Comment:</strong> {activeNode.comment}
        </div>
      )}
    </section>
  );
}
