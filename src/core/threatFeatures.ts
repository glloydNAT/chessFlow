import { Chess } from 'chess.js';
import type {
  HeatmapOptions,
  PieceColor,
  PieceType,
  SpatialHeatmapFrame,
  TemporalHeatmapFrame,
} from '../types/chess';
import {
  algebraicToIndex,
  parseFenBoard,
  walkBoardInfluence,
  type BoardPiece,
} from './heatmap';

export const THREAT_PIECE_VALUES: Record<PieceType, number> = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 0,
};

const CENTER_INDICES = ['d4', 'e4', 'd5', 'e5'].map(algebraicToIndex);
const EXT_CENTER_INDICES = [
  'c3', 'd3', 'e3', 'f3',
  'c4', 'd4', 'e4', 'f4',
  'c5', 'd5', 'e5', 'f5',
  'c6', 'd6', 'e6', 'f6',
].map(algebraicToIndex);

export type GamePhase = 'opening' | 'middlegame' | 'endgame';

export interface BoardThreatState {
  whiteControl: number;
  blackControl: number;
  netControl: number;
  totalTension: number;
  contestedSquares: number;
  whiteControlEntropy: number;
  blackControlEntropy: number;
  centerNetControl: number;
  centerTension: number;
  extCenterNetControl: number;
  pressureOnWhiteKing: number;
  pressureOnBlackKing: number;
  netKingPressureDiff: number;
  attackValueByWhite: number;
  attackValueByBlack: number;
  hangingValueOfWhite: number;
  hangingValueOfBlack: number;
  nonPawnMaterial: number;
  phase: GamePhase;
  cumNetControl: number;
  cumTension: number;
}

export interface CandidateThreatRecord {
  uci: string;
  san: string;
  isChosen: boolean;
  isCapture: boolean;
  isCheck: boolean;
  threatCreated: number;
  attackValueDelta: number;
  hangingValueDelta: number;
  tensionDelta: number;
  kingZoneDelta: number;
  centerControlDelta: number;
  netControlDelta: number;
  afterTension: number;
  afterPressureOnOppKing: number;
}

export interface ChoiceSetSummary {
  legalMoveCount: number;
  chosenThreatPctRank: number;
  chosenTensionPctRank: number;
  chosenKingZonePctRank: number;
  meanThreatCreated: number;
  maxThreatCreated: number;
  stdThreatCreated: number;
  meanTensionDelta: number;
  candidates: CandidateThreatRecord[];
}

function shannonEntropy(values: number[]): number {
  let sum = 0;
  for (const v of values) {
    if (v > 0) sum += v;
  }
  if (sum <= 0) return 0;
  let entropy = 0;
  for (const v of values) {
    if (v > 0) {
      const p = v / sum;
      entropy -= p * Math.log2(p);
    }
  }
  return entropy;
}

function getKingZoneIndices(board: (BoardPiece | null)[], color: PieceColor): number[] {
  const kingIdx = board.findIndex((p) => p?.color === color && p.type === 'k');
  if (kingIdx === -1) return [];
  const row = Math.floor(kingIdx / 8);
  const col = kingIdx % 8;
  const zone: number[] = [];
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      const r = row + dr;
      const c = col + dc;
      if (r >= 0 && r < 8 && c >= 0 && c < 8) {
        zone.push(r * 8 + c);
      }
    }
  }
  return zone;
}

function isPieceHanging(
  idx: number,
  piece: BoardPiece,
  frame: SpatialHeatmapFrame,
): boolean {
  const sq = frame.squares[idx];
  const enemyAttackers = sq.contributors.filter(
    (c) => c.color !== piece.color && c.role === 'attack',
  );
  if (enemyAttackers.length === 0) return false;

  const friendlyDefenders = sq.contributors.filter(
    (c) => c.color === piece.color && c.role === 'defend',
  );

  // Undefended or outnumbered
  if (enemyAttackers.length > friendlyDefenders.length) {
    return true;
  }

  // Attacked by a strictly lower-value piece (excluding kings when defended)
  const targetVal = THREAT_PIECE_VALUES[piece.type];
  const minAttackerVal = Math.min(
    ...enemyAttackers.map((a) => (a.piece === 'k' ? 99 : THREAT_PIECE_VALUES[a.piece])),
  );
  return minAttackerVal < targetVal;
}

export function classifyPhase(nonPawnMaterial: number, ply = 0): GamePhase {
  if (nonPawnMaterial <= 24) return 'endgame';
  if (ply <= 16 && nonPawnMaterial >= 52) return 'opening';
  return 'middlegame';
}

export function extractBoardThreatState(
  fen: string,
  spatialFrame: SpatialHeatmapFrame,
  temporalFrame?: TemporalHeatmapFrame,
): BoardThreatState {
  const board = parseFenBoard(fen);
  const wScores = spatialFrame.squares.map((s) => s.whiteScore);
  const bScores = spatialFrame.squares.map((s) => s.blackScore);

  let contestedSquares = 0;
  for (const sq of spatialFrame.squares) {
    if (sq.tension > 0) contestedSquares += 1;
  }

  let centerNetControl = 0;
  let centerTension = 0;
  for (const idx of CENTER_INDICES) {
    centerNetControl += spatialFrame.squares[idx].net;
    centerTension += spatialFrame.squares[idx].tension;
  }

  let extCenterNetControl = 0;
  for (const idx of EXT_CENTER_INDICES) {
    extCenterNetControl += spatialFrame.squares[idx].net;
  }

  const whiteKingZone = getKingZoneIndices(board, 'w');
  const blackKingZone = getKingZoneIndices(board, 'b');

  let pressureOnWhiteKing = 0;
  for (const idx of whiteKingZone) {
    const sq = spatialFrame.squares[idx];
    pressureOnWhiteKing += sq.blackScore - sq.whiteScore;
  }

  let pressureOnBlackKing = 0;
  for (const idx of blackKingZone) {
    const sq = spatialFrame.squares[idx];
    pressureOnBlackKing += sq.whiteScore - sq.blackScore;
  }

  let attackValueByWhite = 0;
  let attackValueByBlack = 0;
  let hangingValueOfWhite = 0;
  let hangingValueOfBlack = 0;
  let nonPawnMaterial = 0;

  for (let idx = 0; idx < 64; idx++) {
    const piece = board[idx];
    if (!piece) continue;
    const val = THREAT_PIECE_VALUES[piece.type];
    if (piece.type !== 'p' && piece.type !== 'k') {
      nonPawnMaterial += val;
    }

    const sq = spatialFrame.squares[idx];
    if (piece.color === 'b' && sq.whiteCount > 0) {
      attackValueByWhite += val;
      if (isPieceHanging(idx, piece, spatialFrame)) {
        hangingValueOfBlack += val;
      }
    } else if (piece.color === 'w' && sq.blackCount > 0) {
      attackValueByBlack += val;
      if (isPieceHanging(idx, piece, spatialFrame)) {
        hangingValueOfWhite += val;
      }
    }
  }

  let cumNetControl = spatialFrame.netBalance;
  let cumTension = spatialFrame.totalTension;
  if (temporalFrame) {
    cumNetControl = 0;
    cumTension = 0;
    for (const sq of temporalFrame.squares) {
      cumNetControl += sq.net;
      cumTension += sq.tension;
    }
  }

  return {
    whiteControl: spatialFrame.totalWhiteControl,
    blackControl: spatialFrame.totalBlackControl,
    netControl: spatialFrame.netBalance,
    totalTension: spatialFrame.totalTension,
    contestedSquares,
    whiteControlEntropy: shannonEntropy(wScores),
    blackControlEntropy: shannonEntropy(bScores),
    centerNetControl,
    centerTension,
    extCenterNetControl,
    pressureOnWhiteKing,
    pressureOnBlackKing,
    netKingPressureDiff: pressureOnBlackKing - pressureOnWhiteKing,
    attackValueByWhite,
    attackValueByBlack,
    hangingValueOfWhite,
    hangingValueOfBlack,
    nonPawnMaterial,
    phase: classifyPhase(nonPawnMaterial, spatialFrame.ply),
    cumNetControl,
    cumTension,
  };
}

/**
 * Counts how many of `moverColor`'s pieces that were hanging BEFORE the move
 * remain on the board and hanging AFTER `moverColor`'s move.
 */
export function countUnresolvedThreats(
  beforeFen: string,
  beforeSpatial: SpatialHeatmapFrame,
  afterFen: string,
  afterSpatial: SpatialHeatmapFrame,
  moverColor: PieceColor,
): number {
  const beforeBoard = parseFenBoard(beforeFen);
  const afterBoard = parseFenBoard(afterFen);
  let unresolved = 0;

  for (let idx = 0; idx < 64; idx++) {
    const prevPiece = beforeBoard[idx];
    const currPiece = afterBoard[idx];
    if (
      prevPiece &&
      currPiece &&
      prevPiece.color === moverColor &&
      currPiece.color === moverColor &&
      prevPiece.type === currPiece.type &&
      isPieceHanging(idx, prevPiece, beforeSpatial) &&
      isPieceHanging(idx, currPiece, afterSpatial)
    ) {
      unresolved += 1;
    }
  }
  return unresolved;
}

function percentileRank(values: number[], target: number): number {
  if (values.length <= 1) return 0.5;
  let below = 0;
  let equal = 0;
  for (const v of values) {
    if (v < target) below += 1;
    else if (v === target) equal += 1;
  }
  return (below + 0.5 * Math.max(0, equal - 1)) / (values.length - 1);
}

interface FastThreatScratch {
  whiteScore: Float64Array;
  blackScore: Float64Array;
  whiteCount: Uint8Array;
  blackCount: Uint8Array;
  minEnemyAttackerVal: Uint8Array;
}

function createFastThreatScratch(): FastThreatScratch {
  return {
    whiteScore: new Float64Array(64),
    blackScore: new Float64Array(64),
    whiteCount: new Uint8Array(64),
    blackCount: new Uint8Array(64),
    minEnemyAttackerVal: new Uint8Array(64),
  };
}

function computeFastBoardSummary(
  board: (BoardPiece | null)[],
  heatmapOptions: Pick<HeatmapOptions, 'weighting' | 'includeXray'>,
  scratch: FastThreatScratch,
): {
  netControl: number;
  totalTension: number;
  centerNetControl: number;
  pressureOnWhiteKing: number;
  pressureOnBlackKing: number;
  attackValueByWhite: number;
  attackValueByBlack: number;
  hangingValueOfWhite: number;
  hangingValueOfBlack: number;
} {
  scratch.whiteScore.fill(0);
  scratch.blackScore.fill(0);
  scratch.whiteCount.fill(0);
  scratch.blackCount.fill(0);
  scratch.minEnemyAttackerVal.fill(255);

  walkBoardInfluence(board, heatmapOptions, (_fromIndex, piece, toIndex, weight) => {
    if (piece.color === 'w') {
      scratch.whiteScore[toIndex] += weight;
      scratch.whiteCount[toIndex] += 1;
    } else {
      scratch.blackScore[toIndex] += weight;
      scratch.blackCount[toIndex] += 1;
    }

    const target = board[toIndex];
    if (target && target.color !== piece.color) {
      const attackerVal = piece.type === 'k' ? 99 : THREAT_PIECE_VALUES[piece.type];
      if (attackerVal < scratch.minEnemyAttackerVal[toIndex]) {
        scratch.minEnemyAttackerVal[toIndex] = attackerVal;
      }
    }
  });

  let totalWhite = 0;
  let totalBlack = 0;
  let totalTension = 0;
  let attackValueByWhite = 0;
  let attackValueByBlack = 0;
  let hangingValueOfWhite = 0;
  let hangingValueOfBlack = 0;
  let whiteKingIdx = -1;
  let blackKingIdx = -1;

  for (let idx = 0; idx < 64; idx++) {
    const wScore = scratch.whiteScore[idx];
    const bScore = scratch.blackScore[idx];
    totalWhite += wScore;
    totalBlack += bScore;
    totalTension += wScore < bScore ? wScore : bScore;

    const piece = board[idx];
    if (!piece) continue;

    if (piece.type === 'k') {
      if (piece.color === 'w') whiteKingIdx = idx;
      else blackKingIdx = idx;
    }

    const val = THREAT_PIECE_VALUES[piece.type];
    const wCnt = scratch.whiteCount[idx];
    const bCnt = scratch.blackCount[idx];

    if (piece.color === 'b' && wCnt > 0) {
      attackValueByWhite += val;
      if (wCnt > bCnt || scratch.minEnemyAttackerVal[idx] < val) {
        hangingValueOfBlack += val;
      }
    } else if (piece.color === 'w' && bCnt > 0) {
      attackValueByBlack += val;
      if (bCnt > wCnt || scratch.minEnemyAttackerVal[idx] < val) {
        hangingValueOfWhite += val;
      }
    }
  }

  let centerNetControl = 0;
  for (let i = 0; i < CENTER_INDICES.length; i++) {
    const idx = CENTER_INDICES[i];
    centerNetControl += scratch.whiteScore[idx] - scratch.blackScore[idx];
  }

  const computeKingPressure = (kingIdx: number, defender: PieceColor): number => {
    if (kingIdx === -1) return 0;
    const kr = Math.floor(kingIdx / 8);
    const kc = kingIdx % 8;
    let pressure = 0;
    for (let dr = -1; dr <= 1; dr++) {
      const r = kr + dr;
      if (r < 0 || r >= 8) continue;
      for (let dc = -1; dc <= 1; dc++) {
        const c = kc + dc;
        if (c < 0 || c >= 8) continue;
        const idx = r * 8 + c;
        const diff = scratch.whiteScore[idx] - scratch.blackScore[idx];
        pressure += defender === 'w' ? -diff : diff;
      }
    }
    return pressure;
  };

  return {
    netControl: totalWhite - totalBlack,
    totalTension,
    centerNetControl,
    pressureOnWhiteKing: computeKingPressure(whiteKingIdx, 'w'),
    pressureOnBlackKing: computeKingPressure(blackKingIdx, 'b'),
    attackValueByWhite,
    attackValueByBlack,
    hangingValueOfWhite,
    hangingValueOfBlack,
  };
}

/**
 * Evaluates threat/control deltas across every legal move from `beforeFen`
 * using direct in-memory 64-square board mutation (no per-candidate FEN strings),
 * and computes the chosen move's counterfactual rank within that legal choice set.
 */
export function evaluateLegalMoveThreats(
  beforeFen: string,
  actualMoveUci: string,
  heatmapOptions: Pick<HeatmapOptions, 'weighting' | 'includeXray'>,
): ChoiceSetSummary {
  const chess = new Chess(beforeFen);
  const mover = chess.turn();
  const board = parseFenBoard(beforeFen);
  const scratch = createFastThreatScratch();
  const beforeState = computeFastBoardSummary(board, heatmapOptions, scratch);

  const beforeAttackByMover =
    mover === 'w' ? beforeState.attackValueByWhite : beforeState.attackValueByBlack;
  const beforeHangingOfOpp =
    mover === 'w' ? beforeState.hangingValueOfBlack : beforeState.hangingValueOfWhite;
  const beforePressureOnOppKing =
    mover === 'w' ? beforeState.pressureOnBlackKing : beforeState.pressureOnWhiteKing;
  const sign = mover === 'w' ? 1 : -1;

  const legalMoves = chess.moves({ verbose: true });
  const candidates: CandidateThreatRecord[] = [];

  for (const mv of legalMoves) {
    const uci = `${mv.from}${mv.to}${mv.promotion ?? ''}`;
    const fromIdx = algebraicToIndex(mv.from);
    const toIdx = algebraicToIndex(mv.to);

    const origFrom = board[fromIdx];
    const origTo = board[toIdx];

    // Apply move in-place on 64-square board
    board[fromIdx] = null;
    board[toIdx] = mv.promotion
      ? { color: mover, type: mv.promotion as PieceType }
      : origFrom;

    let epIdx = -1;
    let origEp: BoardPiece | null = null;
    if (mv.flags.includes('e')) {
      epIdx = Math.floor(fromIdx / 8) * 8 + (toIdx % 8);
      origEp = board[epIdx];
      board[epIdx] = null;
    }

    let rookFromIdx = -1;
    let rookToIdx = -1;
    let origRookFrom: BoardPiece | null = null;
    let origRookTo: BoardPiece | null = null;
    if (mv.flags.includes('k')) {
      const rowBase = Math.floor(fromIdx / 8) * 8;
      rookFromIdx = rowBase + 7;
      rookToIdx = rowBase + 5;
      origRookFrom = board[rookFromIdx];
      origRookTo = board[rookToIdx];
      board[rookFromIdx] = null;
      board[rookToIdx] = origRookFrom;
    } else if (mv.flags.includes('q')) {
      const rowBase = Math.floor(fromIdx / 8) * 8;
      rookFromIdx = rowBase;
      rookToIdx = rowBase + 3;
      origRookFrom = board[rookFromIdx];
      origRookTo = board[rookToIdx];
      board[rookFromIdx] = null;
      board[rookToIdx] = origRookFrom;
    }

    const afterState = computeFastBoardSummary(board, heatmapOptions, scratch);

    // Restore in-place board
    if (rookFromIdx !== -1) {
      board[rookFromIdx] = origRookFrom;
      board[rookToIdx] = origRookTo;
    }
    if (epIdx !== -1) {
      board[epIdx] = origEp;
    }
    board[fromIdx] = origFrom;
    board[toIdx] = origTo;

    const afterAttackByMover =
      mover === 'w' ? afterState.attackValueByWhite : afterState.attackValueByBlack;
    const afterHangingOfOpp =
      mover === 'w' ? afterState.hangingValueOfBlack : afterState.hangingValueOfWhite;
    const afterPressureOnOppKing =
      mover === 'w' ? afterState.pressureOnBlackKing : afterState.pressureOnWhiteKing;

    const attackValueDelta = afterAttackByMover - beforeAttackByMover;
    const hangingValueDelta = afterHangingOfOpp - beforeHangingOfOpp;
    const threatCreated = attackValueDelta + hangingValueDelta;
    const tensionDelta = afterState.totalTension - beforeState.totalTension;
    const kingZoneDelta = afterPressureOnOppKing - beforePressureOnOppKing;
    const centerControlDelta =
      (afterState.centerNetControl - beforeState.centerNetControl) * sign;
    const netControlDelta = (afterState.netControl - beforeState.netControl) * sign;
    const isCheck = mv.san.endsWith('+') || mv.san.endsWith('#');

    candidates.push({
      uci,
      san: mv.san,
      isChosen: uci === actualMoveUci,
      isCapture: Boolean(mv.captured),
      isCheck,
      threatCreated,
      attackValueDelta,
      hangingValueDelta,
      tensionDelta,
      kingZoneDelta,
      centerControlDelta,
      netControlDelta,
      afterTension: afterState.totalTension,
      afterPressureOnOppKing,
    });
  }

  const threats = candidates.map((c) => c.threatCreated);
  const tensions = candidates.map((c) => c.tensionDelta);
  const kings = candidates.map((c) => c.kingZoneDelta);
  const chosen = candidates.find((c) => c.isChosen);

  const n = Math.max(1, candidates.length);
  const meanThreatCreated = threats.reduce((a, b) => a + b, 0) / n;
  const maxThreatCreated = threats.length > 0 ? Math.max(...threats) : 0;
  const variance =
    threats.reduce((acc, v) => acc + (v - meanThreatCreated) ** 2, 0) / n;
  const meanTensionDelta = tensions.reduce((a, b) => a + b, 0) / n;

  return {
    legalMoveCount: candidates.length,
    chosenThreatPctRank: chosen ? percentileRank(threats, chosen.threatCreated) : 0.5,
    chosenTensionPctRank: chosen ? percentileRank(tensions, chosen.tensionDelta) : 0.5,
    chosenKingZonePctRank: chosen ? percentileRank(kings, chosen.kingZoneDelta) : 0.5,
    meanThreatCreated,
    maxThreatCreated,
    stdThreatCreated: Math.sqrt(variance),
    meanTensionDelta,
    candidates,
  };
}

/**
 * Exports per-ply threat features for an active timeline to CSV (for browser download).
 */
export function buildGameThreatCsv(
  plies: Array<{ ply: number; fen: string; san: string | null; uci: string | null; turn: PieceColor; moveNumber: number }>,
  spatial: SpatialHeatmapFrame[],
  temporal: TemporalHeatmapFrame[],
): string {
  const headers = [
    'ply',
    'move_number',
    'mover_color',
    'san',
    'uci',
    'phase',
    'white_control',
    'black_control',
    'net_control_white',
    'board_tension',
    'contested_squares',
    'center_net_white',
    'center_tension',
    'pressure_on_white_king',
    'pressure_on_black_king',
    'attack_value_by_white',
    'attack_value_by_black',
    'hanging_value_of_white',
    'hanging_value_of_black',
    'cum_net_control_white',
    'cum_tension',
  ];

  const rows: string[] = [headers.join(',')];
  for (let i = 1; i < plies.length; i++) {
    const prev = plies[i - 1];
    const curr = plies[i];
    const state = extractBoardThreatState(curr.fen, spatial[i], temporal[i]);
    const vals = [
      curr.ply,
      curr.moveNumber,
      prev.turn,
      curr.san ?? '',
      curr.uci ?? '',
      state.phase,
      state.whiteControl,
      state.blackControl,
      state.netControl,
      state.totalTension,
      state.contestedSquares,
      state.centerNetControl,
      state.centerTension,
      state.pressureOnWhiteKing,
      state.pressureOnBlackKing,
      state.attackValueByWhite,
      state.attackValueByBlack,
      state.hangingValueOfWhite,
      state.hangingValueOfBlack,
      state.cumNetControl,
      state.cumTension,
    ];
    rows.push(vals.join(','));
  }
  return rows.join('\n');
}
