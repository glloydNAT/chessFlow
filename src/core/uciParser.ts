import type { EnginePvLine, EngineScore, PieceColor } from '../types/chess';

export type ParsedUciMessage =
  | { type: 'id'; key: string; value: string }
  | { type: 'uciok' }
  | { type: 'readyok' }
  | { type: 'bestmove'; move: string; ponder?: string }
  | { type: 'info'; line: EnginePvLine }
  | { type: 'unknown'; raw: string };

/**
 * Parses a single stdout line from a UCI chess engine.
 * Normalizes `score` to White's perspective using `sideToMove`.
 */
export function parseUciLine(rawLine: string, sideToMove: PieceColor): ParsedUciMessage {
  const line = rawLine.trim();
  if (!line) return { type: 'unknown', raw: rawLine };

  if (line === 'uciok') return { type: 'uciok' };
  if (line === 'readyok') return { type: 'readyok' };

  if (line.startsWith('id ')) {
    const rest = line.slice(3).trim();
    const spaceIdx = rest.indexOf(' ');
    if (spaceIdx > 0) {
      return {
        type: 'id',
        key: rest.slice(0, spaceIdx),
        value: rest.slice(spaceIdx + 1).trim(),
      };
    }
  }

  if (line.startsWith('bestmove ')) {
    const tokens = line.split(/\s+/);
    const move = tokens[1] ?? '';
    const ponderIdx = tokens.indexOf('ponder');
    const ponder = ponderIdx !== -1 ? tokens[ponderIdx + 1] : undefined;
    return { type: 'bestmove', move, ponder };
  }

  if (line.startsWith('info ')) {
    const tokens = line.split(/\s+/);
    let depth: number | undefined;
    let seldepth: number | undefined;
    let multipv = 1;
    let score: EngineScore | undefined;
    let nodes: number | undefined;
    let nps: number | undefined;
    let pvUci: string[] = [];

    for (let i = 1; i < tokens.length; i++) {
      const tok = tokens[i];
      if (tok === 'depth' && tokens[i + 1]) {
        depth = Number(tokens[++i]);
      } else if (tok === 'seldepth' && tokens[i + 1]) {
        seldepth = Number(tokens[++i]);
      } else if (tok === 'multipv' && tokens[i + 1]) {
        multipv = Number(tokens[++i]);
      } else if (tok === 'nodes' && tokens[i + 1]) {
        nodes = Number(tokens[++i]);
      } else if (tok === 'nps' && tokens[i + 1]) {
        nps = Number(tokens[++i]);
      } else if (tok === 'score' && tokens[i + 1] && tokens[i + 2]) {
        const kind = tokens[++i];
        const rawVal = Number(tokens[++i]);
        if ((kind === 'cp' || kind === 'mate') && !Number.isNaN(rawVal)) {
          const sign = sideToMove === 'w' ? 1 : -1;
          score = { type: kind, value: rawVal * sign };
        }
      } else if (tok === 'pv') {
        pvUci = tokens.slice(i + 1);
        break;
      }
    }

    if (depth !== undefined && score && pvUci.length > 0) {
      return {
        type: 'info',
        line: {
          multipv,
          depth,
          seldepth,
          score,
          nodes,
          nps,
          pvUci,
        },
      };
    }
  }

  return { type: 'unknown', raw: rawLine };
}

export function formatEngineScore(score: EngineScore): string {
  if (score.type === 'mate') {
    const prefix = score.value > 0 ? '+' : '-';
    return `${prefix}M${Math.abs(score.value)}`;
  }
  const pawns = score.value / 100;
  const sign = pawns > 0 ? '+' : '';
  return `${sign}${pawns.toFixed(2)}`;
}

/**
 * Maps an engine score to a 0..100 percentage representing White's bar height.
 */
export function scoreToWhitePercent(score: EngineScore | undefined): number {
  if (!score) return 50;
  if (score.type === 'mate') {
    return score.value > 0 ? 98 : 2;
  }
  // Smooth logistic mapping capped cleanly at +/-1000 cp
  const clamped = Math.max(-1000, Math.min(1000, score.value));
  const prob = 1 / (1 + Math.exp(-0.004 * clamped));
  return Math.max(4, Math.min(96, prob * 100));
}
