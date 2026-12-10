import { Chess } from 'chess.js';
import { useMemo, useState } from 'react';
import { getCellOverlay } from '../core/colorScale';
import { algebraicToIndex, indexToAlgebraic, parseFenBoard } from '../core/heatmap';
import type {
  HeatmapOptions,
  PieceColor,
  PieceType,
  PlyNode,
  SpatialHeatmapFrame,
  TemporalHeatmapFrame,
} from '../types/chess';
import { PieceSvg } from './PieceSvg';

interface ChessBoardProps {
  plyNode: PlyNode;
  spatialFrame: SpatialHeatmapFrame;
  temporalFrame?: TemporalHeatmapFrame;
  heatmapOptions: HeatmapOptions;
  flipped: boolean;
  interactive: boolean;
  bestMoveUci: string | null;
  inspectedSquare: number | null;
  pinnedSquare: number | null;
  onHoverSquare: (idx: number | null) => void;
  onTogglePinSquare: (idx: number) => void;
  onMove: (move: { from: string; to: string; promotion?: string }) => void;
}

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

function squareCenterPercent(index: number, flipped: boolean): { x: number; y: number } {
  const row = Math.floor(index / 8);
  const col = index % 8;
  const visualRow = flipped ? 7 - row : row;
  const visualCol = flipped ? 7 - col : col;
  return {
    x: visualCol * 12.5 + 6.25,
    y: visualRow * 12.5 + 6.25,
  };
}

export function ChessBoard({
  plyNode,
  spatialFrame,
  temporalFrame,
  heatmapOptions,
  flipped,
  interactive,
  bestMoveUci,
  inspectedSquare,
  pinnedSquare,
  onHoverSquare,
  onTogglePinSquare,
  onMove,
}: ChessBoardProps) {
  const [selectedSquare, setSelectedSquare] = useState<string | null>(null);
  const [dragFrom, setDragFrom] = useState<string | null>(null);
  const [pendingPromotion, setPendingPromotion] = useState<{
    from: string;
    to: string;
    color: PieceColor;
  } | null>(null);

  const board = useMemo(() => parseFenBoard(plyNode.fen), [plyNode.fen]);

  const chessInstance = useMemo(() => new Chess(plyNode.fen), [plyNode.fen]);

  const legalTargets = useMemo(() => {
    if (!interactive || !selectedSquare) return new Map<string, boolean>();
    const moves = chessInstance.moves({
      square: selectedSquare as never,
      verbose: true,
    });
    const map = new Map<string, boolean>();
    for (const mv of moves) {
      map.set(mv.to, Boolean(mv.captured));
    }
    return map;
  }, [chessInstance, interactive, selectedSquare]);

  const activeInspectedIndex = pinnedSquare ?? inspectedSquare;
  const inspectedMetrics =
    activeInspectedIndex !== null ? spatialFrame.squares[activeInspectedIndex] : null;

  const tryExecuteMove = (from: string, to: string) => {
    if (!interactive) return false;
    const legalMoves = chessInstance.moves({
      square: from as never,
      verbose: true,
    });
    const matching = legalMoves.filter((m) => m.to === to);
    if (matching.length === 0) return false;

    const needsPromotion = matching.some((m) => Boolean(m.promotion));
    if (needsPromotion) {
      setPendingPromotion({ from, to, color: plyNode.turn });
      setSelectedSquare(null);
      return true;
    }

    onMove({ from, to });
    setSelectedSquare(null);
    return true;
  };

  const handleSquareClick = (sq: string, idx: number) => {
    if (!interactive) {
      onTogglePinSquare(idx);
      return;
    }

    if (selectedSquare === sq) {
      setSelectedSquare(null);
      return;
    }

    if (selectedSquare && legalTargets.has(sq)) {
      tryExecuteMove(selectedSquare, sq);
      return;
    }

    const occupant = board[idx];
    if (occupant && occupant.color === plyNode.turn) {
      setSelectedSquare(sq);
    } else {
      setSelectedSquare(null);
    }
  };

  const visualSquares = useMemo(() => {
    const order: number[] = [];
    for (let vr = 0; vr < 8; vr++) {
      for (let vc = 0; vc < 8; vc++) {
        const row = flipped ? 7 - vr : vr;
        const col = flipped ? 7 - vc : vc;
        order.push(row * 8 + col);
      }
    }
    return order;
  }, [flipped]);

  const bestMoveArrow = useMemo(() => {
    if (!bestMoveUci || bestMoveUci.length < 4) return null;
    try {
      const fromIdx = algebraicToIndex(bestMoveUci.slice(0, 2));
      const toIdx = algebraicToIndex(bestMoveUci.slice(2, 4));
      return {
        from: squareCenterPercent(fromIdx, flipped),
        to: squareCenterPercent(toIdx, flipped),
      };
    } catch {
      return null;
    }
  }, [bestMoveUci, flipped]);

  return (
    <div className="board-shell">
      <div
        className="chess-board"
        onMouseLeave={() => onHoverSquare(null)}
      >
        {visualSquares.map((idx, visualPos) => {
          const row = Math.floor(idx / 8);
          const col = idx % 8;
          const sq = indexToAlgebraic(idx);
          const isLight = (row + col) % 2 === 0;
          const piece = board[idx];

          const isLastMove = plyNode.from === sq || plyNode.to === sq;
          const isSelected = selectedSquare === sq;
          const isLegalTarget = legalTargets.has(sq);
          const isLegalCapture = legalTargets.get(sq) === true;
          const isCheckedKing =
            plyNode.inCheck && piece?.type === 'k' && piece.color === plyNode.turn;
          const isPinnedInspect = pinnedSquare === idx;

          const overlay = getCellOverlay(idx, spatialFrame, temporalFrame, heatmapOptions);

          const visualRow = Math.floor(visualPos / 8);
          const visualCol = visualPos % 8;
          const showRankLabel = visualCol === 0;
          const showFileLabel = visualRow === 7;
          const rankLabel = String(8 - row);
          const fileLabel = FILES[col];

          return (
            <div
              key={sq}
              data-square={sq}
              className={[
                'board-square',
                isLight ? 'sq-light' : 'sq-dark',
                isLastMove ? 'sq-last-move' : '',
                isSelected ? 'sq-selected' : '',
                isCheckedKing ? 'sq-check' : '',
                isPinnedInspect ? 'sq-pinned' : '',
              ]
                .filter(Boolean)
                .join(' ')}
              onMouseEnter={() => onHoverSquare(idx)}
              onClick={() => handleSquareClick(sq, idx)}
              onContextMenu={(e) => {
                e.preventDefault();
                onTogglePinSquare(idx);
              }}
              onDragOver={(e) => {
                if (interactive) e.preventDefault();
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (dragFrom && dragFrom !== sq) {
                  tryExecuteMove(dragFrom, sq);
                }
                setDragFrom(null);
              }}
            >
              {/* Heatmap tint layer */}
              <div
                className="sq-heatmap-layer"
                style={{ backgroundColor: overlay.backgroundColor }}
              />

              {/* Numeric badge */}
              {overlay.badgeText && (
                <span className={`sq-badge badge-${overlay.badgeTone}`}>
                  {overlay.badgeText}
                </span>
              )}

              {/* Coordinates */}
              {showRankLabel && <span className="coord-rank">{rankLabel}</span>}
              {showFileLabel && <span className="coord-file">{fileLabel}</span>}

              {/* Legal move hints */}
              {isLegalTarget && !isLegalCapture && <span className="legal-dot" />}
              {isLegalTarget && isLegalCapture && <span className="legal-capture-ring" />}

              {/* Piece */}
              {piece && (
                <div
                  className="piece-wrapper"
                  draggable={interactive && piece.color === plyNode.turn}
                  onDragStart={(e) => {
                    if (!interactive || piece.color !== plyNode.turn) {
                      e.preventDefault();
                      return;
                    }
                    setDragFrom(sq);
                    setSelectedSquare(sq);
                    e.dataTransfer.effectAllowed = 'move';
                  }}
                  onDragEnd={() => setDragFrom(null)}
                >
                  <PieceSvg color={piece.color} type={piece.type} className="piece-svg" />
                </div>
              )}
            </div>
          );
        })}

        {/* SVG Overlay for contributor rays and engine best-move arrow */}
        <svg className="board-svg-overlay" viewBox="0 0 100 100" preserveAspectRatio="none">
          <defs>
            <marker
              id="arrow-engine"
              markerWidth="3.2"
              markerHeight="3.2"
              refX="2.2"
              refY="1.6"
              orient="auto"
            >
              <polygon points="0 0, 3.2 1.6, 0 3.2" fill="rgba(16, 185, 129, 0.9)" />
            </marker>
            <marker
              id="arrow-white"
              markerWidth="2.8"
              markerHeight="2.8"
              refX="2"
              refY="1.4"
              orient="auto"
            >
              <polygon points="0 0, 2.8 1.4, 0 2.8" fill="rgba(56, 189, 248, 0.92)" />
            </marker>
            <marker
              id="arrow-black"
              markerWidth="2.8"
              markerHeight="2.8"
              refX="2"
              refY="1.4"
              orient="auto"
            >
              <polygon
                points="0 0, 2.8 1.4, 0 2.8"
                fill={
                  heatmapOptions.colorblindPalette
                    ? 'rgba(249, 115, 22, 0.92)'
                    : 'rgba(244, 63, 94, 0.92)'
                }
              />
            </marker>
          </defs>

          {bestMoveArrow && (
            <line
              x1={bestMoveArrow.from.x}
              y1={bestMoveArrow.from.y}
              x2={bestMoveArrow.to.x}
              y2={bestMoveArrow.to.y}
              stroke="rgba(16, 185, 129, 0.85)"
              strokeWidth="1.55"
              strokeLinecap="round"
              markerEnd="url(#arrow-engine)"
            />
          )}

          {inspectedMetrics &&
            inspectedMetrics.contributors.map((contrib, i) => {
              const fromPt = squareCenterPercent(contrib.fromIndex, flipped);
              const toPt = squareCenterPercent(inspectedMetrics.index, flipped);
              const strokeColor =
                contrib.color === 'w'
                  ? 'rgba(56, 189, 248, 0.85)'
                  : heatmapOptions.colorblindPalette
                    ? 'rgba(249, 115, 22, 0.85)'
                    : 'rgba(244, 63, 94, 0.85)';
              return (
                <line
                  key={`${contrib.from}-${i}`}
                  x1={fromPt.x}
                  y1={fromPt.y}
                  x2={toPt.x}
                  y2={toPt.y}
                  stroke={strokeColor}
                  strokeWidth="0.95"
                  strokeDasharray={contrib.isXray ? '1.8 1.4' : undefined}
                  strokeLinecap="round"
                  markerEnd={contrib.color === 'w' ? 'url(#arrow-white)' : 'url(#arrow-black)'}
                />
              );
            })}
        </svg>

        {/* Pawn promotion chooser */}
        {pendingPromotion && (
          <div className="promotion-backdrop" onClick={() => setPendingPromotion(null)}>
            <div className="promotion-dialog" onClick={(e) => e.stopPropagation()}>
              <span className="promotion-label">Promote to</span>
              <div className="promotion-choices">
                {(['q', 'r', 'b', 'n'] as PieceType[]).map((promo) => (
                  <button
                    key={promo}
                    type="button"
                    className="promotion-btn"
                    onClick={() => {
                      onMove({
                        from: pendingPromotion.from,
                        to: pendingPromotion.to,
                        promotion: promo,
                      });
                      setPendingPromotion(null);
                    }}
                  >
                    <PieceSvg color={pendingPromotion.color} type={promo} className="piece-svg" />
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
