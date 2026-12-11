import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';

/**
 * Streams individual PGN game blocks from a potentially multi-gigabyte .pgn file
 * without loading the entire file into memory.
 */
export async function* streamPgnGames(filePath: string): AsyncGenerator<string> {
  const stream = createReadStream(filePath, { encoding: 'utf8' });
  const rl = createInterface({ input: stream, crlfDelay: Infinity });

  let current: string[] = [];
  let seenMovetext = false;
  let inBraceComment = false;

  for await (const line of rl) {
    const trimmed = line.trim();

    if (!inBraceComment && seenMovetext && /^\[\s*[A-Za-z0-9_]+\s+"/.test(trimmed)) {
      const block = current.join('\n').trim();
      if (block) yield block;
      current = [line];
      seenMovetext = false;
    } else {
      current.push(line);
      if (trimmed && !trimmed.startsWith('[') && !trimmed.startsWith('%')) {
        seenMovetext = true;
      }
    }

    for (const ch of line) {
      if (ch === '{') inBraceComment = true;
      else if (ch === '}') inBraceComment = false;
    }
  }

  const tail = current.join('\n').trim();
  if (tail) yield tail;
}

/**
 * Extracts clock time in seconds from Lichess-style `[%clk H:MM:SS]` or `[%clk MM:SS]` comments.
 */
export function parseClockSeconds(comment: string | undefined): number | null {
  if (!comment) return null;
  const match = comment.match(/\[%clk\s+(\d+):(\d{2})(?::(\d{2}(?:\.\d+)?))?\]/);
  if (!match) return null;

  if (match[3] !== undefined) {
    const hours = Number(match[1]);
    const mins = Number(match[2]);
    const secs = Number(match[3]);
    if (Number.isNaN(hours) || Number.isNaN(mins) || Number.isNaN(secs)) return null;
    return hours * 3600 + mins * 60 + secs;
  }

  const mins = Number(match[1]);
  const secs = Number(match[2]);
  if (Number.isNaN(mins) || Number.isNaN(secs)) return null;
  return mins * 60 + secs;
}

export function parseEloHeader(raw: string | undefined): number | null {
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}

/**
 * Maps standard PGN Result header into White's numeric score: 1.0, 0.5, 0.0, or null.
 */
export function parseResultScoreWhite(result: string | undefined): number | null {
  if (result === '1-0') return 1.0;
  if (result === '0-1') return 0.0;
  if (result === '1/2-1/2') return 0.5;
  return null;
}
