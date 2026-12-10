import { describe, expect, it } from 'vitest';
import { applyMoveAtPly, exportGameToPgn, parsePgnCollection } from './pgn';

const MULTI_PGN = `[Event "Game One"]
[White "Alice"]
[Black "Bob"]
[Result "1-0"]

1. e4 e5 2. Nf3 Nc6 1-0

[Event "Game Two"]
[White "Carol"]
[Black "Dave"]
[Result "0-1"]

1. d4 d5 2. c4 e6 0-1`;

describe('PGN parser and timeline branching', () => {
  it('splits and parses multi-game PGN collections accurately', () => {
    const games = parsePgnCollection(MULTI_PGN);
    expect(games).toHaveLength(2);
    expect(games[0].headers.White).toBe('Alice');
    expect(games[0].plies).toHaveLength(5); // ply 0 + 4 half-moves
    expect(games[0].plies[1].san).toBe('e4');
    expect(games[0].plies[4].san).toBe('Nc6');

    expect(games[1].headers.White).toBe('Carol');
    expect(games[1].plies[1].san).toBe('d4');
  });

  it('advances without branching when playing the existing PGN move, and branches on a new move', () => {
    const [game] = parsePgnCollection(MULTI_PGN);

    // Same move as ply 1 (e2e4) -> does not truncate line
    const sameMove = applyMoveAtPly(game, 0, { from: 'e2', to: 'e4' });
    expect(sameMove).not.toBeNull();
    expect(sameMove!.branched).toBe(false);
    expect(sameMove!.nextPly).toBe(1);
    expect(sameMove!.game.plies).toHaveLength(5);

    // Different move from ply 1 (c7c5 instead of e7e5) -> branches at ply 2
    const branch = applyMoveAtPly(game, 1, { from: 'c7', to: 'c5' });
    expect(branch).not.toBeNull();
    expect(branch!.branched).toBe(true);
    expect(branch!.nextPly).toBe(2);
    expect(branch!.game.plies).toHaveLength(3);
    expect(branch!.game.plies[2].san).toBe('c5');

    const exported = exportGameToPgn(branch!.game);
    expect(exported).toContain('1. e4 c5');
  });
});
