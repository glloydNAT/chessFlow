import { describe, expect, it } from 'vitest';
import { formatEngineScore, parseUciLine, scoreToWhitePercent } from './uciParser';

describe('UCI parser', () => {
  it('normalizes centipawn and mate scores to White perspective', () => {
    const whiteTurn = parseUciLine(
      'info depth 16 seldepth 22 multipv 1 score cp 45 nodes 12000 nps 500000 pv e2e4 e7e5',
      'w',
    );
    expect(whiteTurn.type).toBe('info');
    if (whiteTurn.type === 'info') {
      expect(whiteTurn.line.score).toEqual({ type: 'cp', value: 45 });
      expect(whiteTurn.line.depth).toBe(16);
      expect(whiteTurn.line.pvUci).toEqual(['e2e4', 'e7e5']);
    }

    // When Black is to move and engine reports +120 cp, White's perspective is -120 cp
    const blackTurn = parseUciLine(
      'info depth 14 score cp 120 pv c7c5',
      'b',
    );
    expect(blackTurn.type).toBe('info');
    if (blackTurn.type === 'info') {
      expect(blackTurn.line.score).toEqual({ type: 'cp', value: -120 });
      expect(formatEngineScore(blackTurn.line.score)).toBe('-1.20');
    }

    const mateBlack = parseUciLine('info depth 18 score mate 3 pv d8h4', 'b');
    if (mateBlack.type === 'info') {
      expect(mateBlack.line.score).toEqual({ type: 'mate', value: -3 });
      expect(formatEngineScore(mateBlack.line.score)).toBe('-M3');
      expect(scoreToWhitePercent(mateBlack.line.score)).toBe(2);
    }
  });

  it('parses bestmove and id name', () => {
    expect(parseUciLine('bestmove e2e4 ponder e7e5', 'w')).toEqual({
      type: 'bestmove',
      move: 'e2e4',
      ponder: 'e7e5',
    });

    expect(parseUciLine('id name Stockfish 17.1', 'w')).toEqual({
      type: 'id',
      key: 'name',
      value: 'Stockfish 17.1',
    });
  });
});
