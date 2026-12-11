import type {
  HeatmapOptions,
  PieceColor,
  PieceType,
  PlyNode,
  SpatialHeatmapFrame,
  SquareContributor,
  SquareMetrics,
  TemporalHeatmapFrame,
  TemporalSquareAccumulator,
} from '../types/chess';

export interface BoardPiece {
  color: PieceColor;
  type: PieceType;
}

export const PIECE_WEIGHTS: Record<PieceType, number> = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 1,
};

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const;

export function indexToAlgebraic(index: number): string {
  const row = Math.floor(index / 8);
  const col = index % 8;
  const rank = 8 - row;
  return `${FILES[col]}${rank}`;
}

export function algebraicToIndex(square: string): number {
  const col = FILES.indexOf(square[0] as (typeof FILES)[number]);
  const rank = Number(square[1]);
  if (col < 0 || Number.isNaN(rank) || rank < 1 || rank > 8) {
    throw new Error(`Invalid algebraic square: ${square}`);
  }
  const row = 8 - rank;
  return row * 8 + col;
}

/**
 * Parses the piece-placement segment of a FEN string into a 64-square array
 * ordered from a8 (index 0) to h1 (index 63).
 */
export function parseFenBoard(fen: string): (BoardPiece | null)[] {
  const placement = fen.trim().split(/\s+/)[0];
  if (!placement) {
    throw new Error(`Invalid FEN: "${fen}"`);
  }
  const board: (BoardPiece | null)[] = new Array(64).fill(null);
  const ranks = placement.split('/');
  if (ranks.length !== 8) {
    throw new Error(`Invalid FEN placement (expected 8 ranks): "${placement}"`);
  }

  for (let row = 0; row < 8; row++) {
    let col = 0;
    for (const ch of ranks[row]) {
      if (ch >= '1' && ch <= '8') {
        col += Number(ch);
      } else {
        const lower = ch.toLowerCase() as PieceType;
        if (!('pnbrqk'.includes(lower))) {
          throw new Error(`Unexpected FEN piece character "${ch}"`);
        }
        const color: PieceColor = ch === ch.toUpperCase() ? 'w' : 'b';
        if (col >= 8) {
          throw new Error(`FEN rank overflow at row ${row}`);
        }
        board[row * 8 + col] = { color, type: lower };
        col += 1;
      }
    }
    if (col !== 8) {
      throw new Error(`FEN rank ${8 - row} does not have 8 squares`);
    }
  }
  return board;
}

const KNIGHT_DELTAS: ReadonlyArray<readonly [number, number]> = [
  [-2, -1],
  [-2, 1],
  [-1, -2],
  [-1, 2],
  [1, -2],
  [1, 2],
  [2, -1],
  [2, 1],
];

const KING_DELTAS: ReadonlyArray<readonly [number, number]> = [
  [-1, -1],
  [-1, 0],
  [-1, 1],
  [0, -1],
  [0, 1],
  [1, -1],
  [1, 0],
  [1, 1],
];

const DIAG_DIRS: ReadonlyArray<readonly [number, number]> = [
  [-1, -1],
  [-1, 1],
  [1, -1],
  [1, 1],
];

const ORTHO_DIRS: ReadonlyArray<readonly [number, number]> = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
];

const ALL_SLIDE_DIRS: ReadonlyArray<readonly [number, number]> = [...DIAG_DIRS, ...ORTHO_DIRS];

function canSupportRay(piece: BoardPiece, isDiagonal: boolean): boolean {
  if (piece.type === 'q') return true;
  return isDiagonal ? piece.type === 'b' : piece.type === 'r';
}

export type InfluenceVisitor = (
  fromIndex: number,
  piece: BoardPiece,
  toIndex: number,
  weight: number,
  isXray: boolean,
) => void;

/**
 * Shared piece-influence traversal for a 64-square board array.
 * Invokes `visitor` for every square influenced by every piece on `board`.
 */
export function walkBoardInfluence(
  board: (BoardPiece | null)[],
  options: Pick<HeatmapOptions, 'weighting' | 'includeXray'>,
  visitor: InfluenceVisitor,
): void {
  const valueWeighted = options.weighting === 'value';

  for (let fromIndex = 0; fromIndex < 64; fromIndex++) {
    const piece = board[fromIndex];
    if (!piece) continue;
    const row = Math.floor(fromIndex / 8);
    const col = fromIndex % 8;
    const weight = valueWeighted ? PIECE_WEIGHTS[piece.type] : 1;

    if (piece.type === 'p') {
      const dr = piece.color === 'w' ? -1 : 1;
      const tr = row + dr;
      if (tr >= 0 && tr < 8) {
        if (col - 1 >= 0) visitor(fromIndex, piece, tr * 8 + (col - 1), weight, false);
        if (col + 1 < 8) visitor(fromIndex, piece, tr * 8 + (col + 1), weight, false);
      }
      continue;
    }

    if (piece.type === 'n') {
      for (const [dr, dc] of KNIGHT_DELTAS) {
        const tr = row + dr;
        const tc = col + dc;
        if (tr >= 0 && tr < 8 && tc >= 0 && tc < 8) {
          visitor(fromIndex, piece, tr * 8 + tc, weight, false);
        }
      }
      continue;
    }

    if (piece.type === 'k') {
      for (const [dr, dc] of KING_DELTAS) {
        const tr = row + dr;
        const tc = col + dc;
        if (tr >= 0 && tr < 8 && tc >= 0 && tc < 8) {
          visitor(fromIndex, piece, tr * 8 + tc, weight, false);
        }
      }
      continue;
    }

    const dirs =
      piece.type === 'b' ? DIAG_DIRS : piece.type === 'r' ? ORTHO_DIRS : ALL_SLIDE_DIRS;

    for (const [dr, dc] of dirs) {
      const isDiagonal = dr !== 0 && dc !== 0;
      let r = row + dr;
      let c = col + dc;
      let xrayActive = false;

      while (r >= 0 && r < 8 && c >= 0 && c < 8) {
        const idx = r * 8 + c;
        const occupant = board[idx];
        visitor(fromIndex, piece, idx, weight, xrayActive);

        if (occupant) {
          if (
            options.includeXray &&
            occupant.color === piece.color &&
            canSupportRay(occupant, isDiagonal)
          ) {
            xrayActive = true;
            r += dr;
            c += dc;
            continue;
          }
          break;
        }
        r += dr;
        c += dc;
      }
    }
  }
}

/**
 * Computes per-square piece-generated threat and control metrics for a single ply FEN.
 */
export function computeSpatialHeatmap(
  ply: number,
  fen: string,
  options: Pick<HeatmapOptions, 'weighting' | 'includeXray'>,
): SpatialHeatmapFrame {
  const board = parseFenBoard(fen);
  const squares: SquareMetrics[] = Array.from({ length: 64 }, (_, index) => ({
    square: indexToAlgebraic(index),
    index,
    whiteScore: 0,
    blackScore: 0,
    net: 0,
    tension: 0,
    whiteCount: 0,
    blackCount: 0,
    contributors: [],
  }));

  walkBoardInfluence(board, options, (fromIndex, piece, toIndex, weight, isXray) => {
    const target = board[toIndex];
    const role: SquareContributor['role'] = !target
      ? 'control'
      : target.color === piece.color
        ? 'defend'
        : 'attack';

    const cell = squares[toIndex];
    if (piece.color === 'w') {
      cell.whiteScore += weight;
      cell.whiteCount += 1;
    } else {
      cell.blackScore += weight;
      cell.blackCount += 1;
    }

    cell.contributors.push({
      from: indexToAlgebraic(fromIndex),
      fromIndex,
      color: piece.color,
      piece: piece.type,
      weight,
      role,
      isXray,
    });
  });

  let totalWhiteControl = 0;
  let totalBlackControl = 0;
  let totalTension = 0;

  for (const sq of squares) {
    sq.net = sq.whiteScore - sq.blackScore;
    sq.tension = Math.min(sq.whiteScore, sq.blackScore);
    totalWhiteControl += sq.whiteScore;
    totalBlackControl += sq.blackScore;
    totalTension += sq.tension;
  }

  return {
    ply,
    fen,
    squares,
    totalWhiteControl,
    totalBlackControl,
    totalTension,
    netBalance: totalWhiteControl - totalBlackControl,
  };
}

/**
 * Precomputes both per-ply spatial frames and running temporal cumulative frames
 * across an entire game/branch ply sequence.
 */
export function computeGameHeatmaps(
  plies: PlyNode[],
  options: Pick<HeatmapOptions, 'weighting' | 'includeXray' | 'temporalDecay'>,
): {
  spatial: SpatialHeatmapFrame[];
  temporal: TemporalHeatmapFrame[];
} {
  const decay = Math.min(1, Math.max(0.1, options.temporalDecay));
  const spatial: SpatialHeatmapFrame[] = [];
  const temporal: TemporalHeatmapFrame[] = [];

  const runningWhite = new Float64Array(64);
  const runningBlack = new Float64Array(64);

  for (let i = 0; i < plies.length; i++) {
    const node = plies[i];
    const sp = computeSpatialHeatmap(node.ply, node.fen, options);
    spatial.push(sp);

    let maxAbsNet = 0;
    let maxSideScore = 0;
    let maxTension = 0;

    const accSquares: TemporalSquareAccumulator[] = new Array(64);
    for (let s = 0; s < 64; s++) {
      const sq = sp.squares[s];
      runningWhite[s] = runningWhite[s] * decay + sq.whiteScore;
      runningBlack[s] = runningBlack[s] * decay + sq.blackScore;

      const w = runningWhite[s];
      const b = runningBlack[s];
      const net = w - b;
      const tension = Math.min(w, b);

      if (Math.abs(net) > maxAbsNet) maxAbsNet = Math.abs(net);
      if (w > maxSideScore) maxSideScore = w;
      if (b > maxSideScore) maxSideScore = b;
      if (tension > maxTension) maxTension = tension;

      accSquares[s] = {
        square: sq.square,
        index: s,
        whiteScore: w,
        blackScore: b,
        net,
        tension,
      };
    }

    temporal.push({
      ply: node.ply,
      squares: accSquares,
      maxAbsNet,
      maxSideScore,
      maxTension,
    });
  }

  return { spatial, temporal };
}
