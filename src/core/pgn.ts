import { Chess, DEFAULT_POSITION } from 'chess.js';
import type { PgnGameRecord, PieceColor, PlyNode } from '../types/chess';

/**
 * Splits a raw PGN string containing one or more games into individual PGN blocks.
 * Respects braces `{...}` so header-like tokens inside comments do not cause false splits.
 */
export function splitMultiGamePgn(rawText: string): string[] {
  const normalized = rawText.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  const games: string[] = [];
  let current: string[] = [];
  let seenMovetext = false;
  let inBraceComment = false;

  const lines = normalized.split('\n');
  for (const line of lines) {
    const trimmed = line.trim();

    if (!inBraceComment && seenMovetext && /^\[\s*[A-Za-z0-9_]+\s+"/.test(trimmed)) {
      const block = current.join('\n').trim();
      if (block) games.push(block);
      current = [line];
      seenMovetext = false;
    } else {
      current.push(line);
      if (trimmed && !trimmed.startsWith('[') && !trimmed.startsWith('%')) {
        seenMovetext = true;
      }
    }

    // Track brace comments across lines
    for (const ch of line) {
      if (ch === '{') inBraceComment = true;
      else if (ch === '}') inBraceComment = false;
    }
  }

  const tail = current.join('\n').trim();
  if (tail) games.push(tail);
  return games;
}

function buildTitleFromHeaders(headers: Record<string, string>, fallbackIndex: number): string {
  const white = headers.White && headers.White !== '?' ? headers.White : 'White';
  const black = headers.Black && headers.Black !== '?' ? headers.Black : 'Black';
  const event = headers.Event && headers.Event !== '?' ? headers.Event : '';
  const result = headers.Result && headers.Result !== '*' ? ` (${headers.Result})` : '';
  if (headers.White || headers.Black) {
    return `${white} vs ${black}${result}${event ? ` — ${event}` : ''}`;
  }
  return event || `Game ${fallbackIndex + 1}`;
}

function getSideToMoveFromFen(fen: string): PieceColor {
  const parts = fen.split(/\s+/);
  return parts[1] === 'b' ? 'b' : 'w';
}

function getMoveNumberFromFen(fen: string): number {
  const parts = fen.split(/\s+/);
  const fullmove = Number(parts[5]);
  return Number.isNaN(fullmove) ? 1 : fullmove;
}

export function parsePgnGame(rawPgn: string, index = 0): PgnGameRecord {
  const chess = new Chess();
  chess.loadPgn(rawPgn, { strict: false });

  const headers = chess.getHeaders();
  const commentEntries = chess.getComments();
  const commentsByFen = new Map<string, string>();
  for (const entry of commentEntries) {
    commentsByFen.set(entry.fen, entry.comment);
  }

  const moves = chess.history({ verbose: true });
  const initialFen = moves.length > 0 ? moves[0].before : chess.fen();

  const replay = new Chess(initialFen);
  const plies: PlyNode[] = [
    {
      ply: 0,
      fen: replay.fen(),
      san: null,
      uci: null,
      from: null,
      to: null,
      turn: getSideToMoveFromFen(replay.fen()),
      moveNumber: getMoveNumberFromFen(replay.fen()),
      isWhiteMove: false,
      inCheck: replay.inCheck(),
      isCheckmate: replay.isCheckmate(),
      isStalemate: replay.isStalemate(),
      isDraw: replay.isDraw(),
      comment: commentsByFen.get(replay.fen()),
    },
  ];

  for (let i = 0; i < moves.length; i++) {
    const mv = moves[i];
    const moveNumber = getMoveNumberFromFen(mv.before);
    const executed = replay.move({
      from: mv.from,
      to: mv.to,
      promotion: mv.promotion,
    });
    const fenAfter = replay.fen();
    plies.push({
      ply: i + 1,
      fen: fenAfter,
      san: executed.san,
      uci: `${executed.from}${executed.to}${executed.promotion ?? ''}`,
      from: executed.from,
      to: executed.to,
      turn: replay.turn(),
      moveNumber,
      isWhiteMove: executed.color === 'w',
      inCheck: replay.inCheck(),
      isCheckmate: replay.isCheckmate(),
      isStalemate: replay.isStalemate(),
      isDraw: replay.isDraw(),
      comment: commentsByFen.get(fenAfter),
    });
  }

  return {
    id: `game-${index}-${Date.now()}`,
    title: buildTitleFromHeaders(headers, index),
    headers,
    rawPgn,
    initialFen,
    plies,
  };
}

export function parsePgnCollection(rawText: string): PgnGameRecord[] {
  const chunks = splitMultiGamePgn(rawText);
  const parsed: PgnGameRecord[] = [];
  for (let i = 0; i < chunks.length; i++) {
    try {
      parsed.push(parsePgnGame(chunks[i], i));
    } catch {
      // Skip malformed chunks when loading multi-game files
    }
  }
  if (parsed.length === 0 && chunks.length > 0) {
    // Throw a descriptive error from the first chunk
    parsePgnGame(chunks[0], 0);
  }
  return parsed;
}

export function createBlankGame(initialFen = DEFAULT_POSITION): PgnGameRecord {
  const chess = new Chess(initialFen);
  return {
    id: `live-${Date.now()}`,
    title: 'Interactive Board',
    headers: {
      Event: 'Free Play / Analysis',
      White: 'White',
      Black: 'Black',
      Result: '*',
      ...(initialFen !== DEFAULT_POSITION ? { FEN: initialFen, SetUp: '1' } : {}),
    },
    rawPgn: '',
    initialFen: chess.fen(),
    plies: [
      {
        ply: 0,
        fen: chess.fen(),
        san: null,
        uci: null,
        from: null,
        to: null,
        turn: chess.turn(),
        moveNumber: getMoveNumberFromFen(chess.fen()),
        isWhiteMove: false,
        inCheck: chess.inCheck(),
        isCheckmate: chess.isCheckmate(),
        isStalemate: chess.isStalemate(),
        isDraw: chess.isDraw(),
      },
    ],
  };
}

/**
 * Applies a legal move at `fromPly`. If the move matches the existing next ply in
 * the timeline, it advances along the existing line; otherwise it branches from `fromPly`.
 */
export function applyMoveAtPly(
  game: PgnGameRecord,
  fromPly: number,
  moveInput: { from: string; to: string; promotion?: string },
): { game: PgnGameRecord; nextPly: number; branched: boolean } | null {
  const baseNode = game.plies[fromPly];
  if (!baseNode) return null;

  const chess = new Chess(baseNode.fen);
  let executed;
  try {
    executed = chess.move(moveInput);
  } catch {
    return null;
  }

  const uci = `${executed.from}${executed.to}${executed.promotion ?? ''}`;
  const existingNext = game.plies[fromPly + 1];
  if (existingNext && existingNext.uci === uci) {
    return { game, nextPly: fromPly + 1, branched: false };
  }

  const nextNode: PlyNode = {
    ply: fromPly + 1,
    fen: chess.fen(),
    san: executed.san,
    uci,
    from: executed.from,
    to: executed.to,
    turn: chess.turn(),
    moveNumber: getMoveNumberFromFen(baseNode.fen),
    isWhiteMove: executed.color === 'w',
    inCheck: chess.inCheck(),
    isCheckmate: chess.isCheckmate(),
    isStalemate: chess.isStalemate(),
    isDraw: chess.isDraw(),
  };

  const nextPlies = [...game.plies.slice(0, fromPly + 1), nextNode];
  return {
    game: {
      ...game,
      plies: nextPlies,
    },
    nextPly: fromPly + 1,
    branched: fromPly < game.plies.length - 1,
  };
}

export function exportGameToPgn(game: PgnGameRecord): string {
  const chess = new Chess(game.initialFen);
  for (const [k, v] of Object.entries(game.headers)) {
    if (v !== undefined && v !== null) {
      chess.setHeader(k, v);
    }
  }
  for (let i = 1; i < game.plies.length; i++) {
    const node = game.plies[i];
    if (node.from && node.to) {
      const promo = node.uci && node.uci.length > 4 ? node.uci[4] : undefined;
      chess.move({ from: node.from, to: node.to, promotion: promo });
    }
  }
  return chess.pgn();
}
