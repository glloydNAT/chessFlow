import { DEFAULT_POSITION } from 'chess.js';
import { describe, expect, it } from 'vitest';
import { computeSpatialHeatmap } from './heatmap';
import {
  countUnresolvedThreats,
  evaluateLegalMoveThreats,
  extractBoardThreatState,
} from './threatFeatures';

describe('threatFeatures', () => {
  it('detects direct attacked and hanging pieces and king-zone pressure', () => {
    // White Queen on h5 attacks undefended f7 pawn and e5 pawn; Black king on e8
    const fen = 'rnbqkbnr/pppp1ppp/8/4p2Q/4P3/8/PPPP1PPP/RNB1KBNR w KQkq - 2 3';
    const spatial = computeSpatialHeatmap(4, fen, {
      weighting: 'count',
      includeXray: false,
    });
    const state = extractBoardThreatState(fen, spatial);

    const baseSpatial = computeSpatialHeatmap(0, DEFAULT_POSITION, {
      weighting: 'count',
      includeXray: false,
    });
    const baseState = extractBoardThreatState(DEFAULT_POSITION, baseSpatial);

    // Qh5 attacks e5 (1) and h7 (1) and f7 (1), though f7/h7 are defended by Ke8/Rh8;
    // e5 is undefended -> hangingValueOfBlack >= 1, and pressureOnBlackKing increases vs startpos
    expect(state.attackValueByWhite).toBeGreaterThanOrEqual(3);
    expect(state.hangingValueOfBlack).toBeGreaterThanOrEqual(1);
    expect(state.pressureOnBlackKing).toBeGreaterThan(baseState.pressureOnBlackKing);
    expect(state.whiteControlEntropy).toBeGreaterThan(3);
  });

  it('tracks unresolved hanging threats across a ply', () => {
    // Black knight on c6 is undefended and attacked by White bishop on b5
    const beforeFen = 'r1bqkbnr/pppp1ppp/2n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3';
    // Black ignores Nc6 and plays a6 instead (Wait: a6 attacks Bb5, Nc6 still hangs to Bb5)
    const afterFen = 'r1bqkbnr/1ppp1ppp/p1n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 4';

    const beforeSp = computeSpatialHeatmap(5, beforeFen, {
      weighting: 'count',
      includeXray: false,
    });
    const afterSp = computeSpatialHeatmap(6, afterFen, {
      weighting: 'count',
      includeXray: false,
    });

    // Nc6 (3) attacked by Bb5 (3) with 1 defender (b7): wait — on b7/d7, b7 defends c6 (1 defender vs 1 attacker, equal value 3 vs 3).
    // Now test an undefended rook on a8 attacked by bishop on c6!
    const undefBefore = 'r3k3/8/2B5/8/8/8/8/4K3 b - - 0 1';
    const undefAfter = 'r4k2/8/2B5/8/8/8/8/4K3 w - - 1 2';
    const uBeforeSp = computeSpatialHeatmap(0, undefBefore, {
      weighting: 'count',
      includeXray: false,
    });
    const uAfterSp = computeSpatialHeatmap(1, undefAfter, {
      weighting: 'count',
      includeXray: false,
    });
    expect(countUnresolvedThreats(undefBefore, uBeforeSp, undefAfter, uAfterSp, 'b')).toBe(1);
    expect(beforeSp.ply).toBe(5);
    expect(afterSp.ply).toBe(6);
  });

  it('computes counterfactual legal-move threat distributions and percentile rank', () => {
    const choice = evaluateLegalMoveThreats(DEFAULT_POSITION, 'e2e4', {
      weighting: 'count',
      includeXray: false,
    });
    expect(choice.legalMoveCount).toBe(20);
    expect(choice.candidates.filter((c) => c.isChosen)).toHaveLength(1);
    expect(choice.chosenThreatPctRank).toBeGreaterThanOrEqual(0);
    expect(choice.chosenThreatPctRank).toBeLessThanOrEqual(1);
  });
});
