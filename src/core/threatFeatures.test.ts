import { Chess, DEFAULT_POSITION } from 'chess.js';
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

  it('matches FEN-based computeSpatialHeatmap across castling, en passant, promotion, and X-ray modes', () => {
    const testPositions = [
      // White can castle kingside or queenside; black pawn on d5 can be captured or pushed against
      'r3k2r/pppq1ppp/2npbn2/3pp3/4P3/2NPBN2/PPPQ1PPP/R3K2R w KQkq - 0 8',
      // En passant on d6 + pawn promotion on g8
      '4k3/6P1/8/3pP3/8/8/8/4K3 w - d6 0 1',
    ];

    for (const fen of testPositions) {
      for (const includeXray of [false, true]) {
        for (const weighting of ['count', 'value'] as const) {
          const chess = new Chess(fen);
          const mover = chess.turn();
          const sign = mover === 'w' ? 1 : -1;
          const beforeSp = computeSpatialHeatmap(0, fen, { weighting, includeXray });
          const beforeSt = extractBoardThreatState(fen, beforeSp);

          const fast = evaluateLegalMoveThreats(fen, '', { weighting, includeXray });
          const moves = chess.moves({ verbose: true });
          expect(fast.legalMoveCount).toBe(moves.length);

          for (const mv of moves) {
            const uci = `${mv.from}${mv.to}${mv.promotion ?? ''}`;
            const cand = fast.candidates.find((c) => c.uci === uci)!;
            expect(cand).toBeDefined();

            chess.move({ from: mv.from, to: mv.to, promotion: mv.promotion });
            const afterFen = chess.fen();
            const afterSp = computeSpatialHeatmap(0, afterFen, { weighting, includeXray });
            const afterSt = extractBoardThreatState(afterFen, afterSp);
            const expectedCheck = chess.inCheck();
            chess.undo();

            const expAttackDelta =
              (mover === 'w' ? afterSt.attackValueByWhite : afterSt.attackValueByBlack) -
              (mover === 'w' ? beforeSt.attackValueByWhite : beforeSt.attackValueByBlack);
            const expHangingDelta =
              (mover === 'w' ? afterSt.hangingValueOfBlack : afterSt.hangingValueOfWhite) -
              (mover === 'w' ? beforeSt.hangingValueOfBlack : beforeSt.hangingValueOfWhite);
            const expKingDelta =
              (mover === 'w' ? afterSt.pressureOnBlackKing : afterSt.pressureOnWhiteKing) -
              (mover === 'w' ? beforeSt.pressureOnBlackKing : beforeSt.pressureOnWhiteKing);

            expect(cand.isCheck).toBe(expectedCheck);
            expect(cand.attackValueDelta).toBe(expAttackDelta);
            expect(cand.hangingValueDelta).toBe(expHangingDelta);
            expect(cand.threatCreated).toBe(expAttackDelta + expHangingDelta);
            expect(cand.tensionDelta).toBe(afterSt.totalTension - beforeSt.totalTension);
            expect(cand.kingZoneDelta).toBe(expKingDelta);
            expect(cand.centerControlDelta).toBe(
              (afterSt.centerNetControl - beforeSt.centerNetControl) * sign,
            );
            expect(cand.netControlDelta).toBe(
              (afterSt.netControl - beforeSt.netControl) * sign,
            );
          }
        }
      }
    }
  });
});
