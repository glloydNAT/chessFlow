import { DEFAULT_POSITION } from 'chess.js';
import { describe, expect, it } from 'vitest';
import {
  algebraicToIndex,
  computeGameHeatmaps,
  computeSpatialHeatmap,
} from './heatmap';
import type { PlyNode } from '../types/chess';

describe('computeSpatialHeatmap', () => {
  it('computes starting position pawn diagonal control without counting forward pawn pushes', () => {
    const frame = computeSpatialHeatmap(0, DEFAULT_POSITION, {
      weighting: 'count',
      includeXray: false,
    });

    // On rank 3, a3 is controlled by b2 pawn + Nb1 (2), c3 by b2 + d2 + Nb1 (3), e3 by d2 + f2 (2)
    expect(frame.squares[algebraicToIndex('a3')].whiteCount).toBe(2);
    expect(frame.squares[algebraicToIndex('b3')].whiteCount).toBe(2);
    expect(frame.squares[algebraicToIndex('c3')].whiteCount).toBe(3);
    expect(frame.squares[algebraicToIndex('e3')].whiteCount).toBe(2);

    // Knights defend d2 (Nb1) and e2 (Ng1) and control c3/a3/f3/h3
    expect(frame.squares[algebraicToIndex('d2')].whiteCount).toBeGreaterThanOrEqual(4); // Qd1, Bc1, Ke1, Nb1
    // e4/d4 have zero control at ply 0
    expect(frame.squares[algebraicToIndex('e4')].whiteCount).toBe(0);
    expect(frame.squares[algebraicToIndex('e4')].blackCount).toBe(0);
  });

  it('respects slider blocking and X-ray battery toggle', () => {
    // White rooks on e1 and e2, Black pawn on e7, White queen on a1 -> test Alekhine battery on e-file
    const fen = '4k3/4p3/8/8/8/8/4R3/4R1K1 w - - 0 1';

    const noXray = computeSpatialHeatmap(1, fen, {
      weighting: 'count',
      includeXray: false,
    });
    // e7 is attacked only by e2 rook (1) when X-ray is off
    expect(noXray.squares[algebraicToIndex('e7')].whiteCount).toBe(1);

    const withXray = computeSpatialHeatmap(1, fen, {
      weighting: 'count',
      includeXray: true,
    });
    // With X-ray battery enabled, e1 rook supports through e2 rook onto e7!
    expect(withXray.squares[algebraicToIndex('e7')].whiteCount).toBe(2);
    const e7Xray = withXray.squares[algebraicToIndex('e7')].contributors.find(
      (c) => c.from === 'e1',
    );
    expect(e7Xray?.isXray).toBe(true);
  });

  it('computes tension as min(white, black) and supports piece-value weighting', () => {
    // White Rook on d1, Black Queen on d8, both attacking empty d4
    const fen = '3qk3/8/8/8/8/8/8/3R2K1 w - - 0 1';
    const countFrame = computeSpatialHeatmap(0, fen, {
      weighting: 'count',
      includeXray: false,
    });
    const d4Count = countFrame.squares[algebraicToIndex('d4')];
    expect(d4Count.whiteScore).toBe(1);
    expect(d4Count.blackScore).toBe(1);
    expect(d4Count.net).toBe(0);
    expect(d4Count.tension).toBe(1);

    const valueFrame = computeSpatialHeatmap(0, fen, {
      weighting: 'value',
      includeXray: false,
    });
    const d4Value = valueFrame.squares[algebraicToIndex('d4')];
    expect(d4Value.whiteScore).toBe(5); // Rook
    expect(d4Value.blackScore).toBe(9); // Queen
    expect(d4Value.net).toBe(-4);
    expect(d4Value.tension).toBe(5);
  });
});

describe('computeGameHeatmaps temporal accumulation', () => {
  it('accumulates pure sum (decay=1.0) and decayed sum across plies', () => {
    const plies: PlyNode[] = [
      {
        ply: 0,
        fen: DEFAULT_POSITION,
        san: null,
        uci: null,
        from: null,
        to: null,
        turn: 'w',
        moveNumber: 1,
        isWhiteMove: false,
        inCheck: false,
        isCheckmate: false,
        isStalemate: false,
        isDraw: false,
      },
      {
        ply: 1,
        fen: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1',
        san: 'e4',
        uci: 'e2e4',
        from: 'e2',
        to: 'e4',
        turn: 'b',
        moveNumber: 1,
        isWhiteMove: true,
        inCheck: false,
        isCheckmate: false,
        isStalemate: false,
        isDraw: false,
      },
    ];

    const pureSum = computeGameHeatmaps(plies, {
      weighting: 'count',
      includeXray: false,
      temporalDecay: 1.0,
    });
    const d5Idx = algebraicToIndex('d5');
    // At ply 0, e2 pawn does not control d5; at ply 1 (after 1. e4), e4 pawn controls d5 (1)
    expect(pureSum.temporal[0].squares[d5Idx].whiteScore).toBe(0);
    expect(pureSum.temporal[1].squares[d5Idx].whiteScore).toBe(1);

    // At c3: ply 0 whiteCount = 3 (b2, d2, Nb1), ply 1 whiteCount = 3 -> pure sum at ply 1 = 6
    const c3Idx = algebraicToIndex('c3');
    expect(pureSum.temporal[1].squares[c3Idx].whiteScore).toBe(6);

    const decayed = computeGameHeatmaps(plies, {
      weighting: 'count',
      includeXray: false,
      temporalDecay: 0.5,
    });
    // Decayed: 3 * 0.5 + 3 = 4.5
    expect(decayed.temporal[1].squares[c3Idx].whiteScore).toBe(4.5);
  });
});
