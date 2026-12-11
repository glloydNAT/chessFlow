import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runExtraction } from './extract';
import { parseClockSeconds, parseEloHeader, parseResultScoreWhite } from './pgnStream';

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('headless PGN stream helpers', () => {
  it('parses [%clk] timestamps, Elo headers, and PGN results', () => {
    expect(parseClockSeconds('[%clk 0:09:45]')).toBe(585);
    expect(parseClockSeconds('[%clk 1:02:03.5]')).toBe(3723.5);
    expect(parseClockSeconds('No clock here')).toBeNull();
    expect(parseEloHeader('2415')).toBe(2415);
    expect(parseEloHeader('?')).toBeNull();
    expect(parseResultScoreWhite('1-0')).toBe(1.0);
    expect(parseResultScoreWhite('1/2-1/2')).toBe(0.5);
    expect(parseResultScoreWhite('0-1')).toBe(0.0);
  });

  it('extracts sample games, plies, and candidates in --no-engine mode', async () => {
    const outDir = mkdtempSync(join(tmpdir(), 'chessflow-extract-'));
    tempDirs.push(outDir);

    const stats = await runExtraction({
      useSample: true,
      outDir,
      format: 'both',
      maxGames: 1,
      depth: 8,
      multipv: 3,
      noEngine: true,
      includeXray: false,
      weighting: 'count',
      decay: 1.0,
      emitCandidates: true,
      sampleEvery: 1,
    });

    expect(stats.gamesProcessed).toBe(1);
    expect(stats.pliesWritten).toBe(33); // Morphy Opera Game has 33 plies
    expect(stats.candidatesWritten).toBeGreaterThan(300);

    const gamesJsonl = readFileSync(join(outDir, 'games.jsonl'), 'utf8').trim().split('\n');
    expect(gamesJsonl).toHaveLength(1);
    expect(JSON.parse(gamesJsonl[0]).white).toBe('Paul Morphy');

    const pliesCsv = readFileSync(join(outDir, 'plies.csv'), 'utf8').trim().split('\n');
    expect(pliesCsv).toHaveLength(34); // header + 33 plies
  });

  it('shards and merges parallel --workers cleanly with unique game IDs and single CSV header', async () => {
    const outDir = mkdtempSync(join(tmpdir(), 'chessflow-parallel-'));
    tempDirs.push(outDir);

    const stats = await runExtraction({
      useSample: true,
      outDir,
      format: 'both',
      maxGames: 3,
      depth: 6,
      multipv: 2,
      noEngine: true,
      includeXray: false,
      weighting: 'count',
      decay: 1.0,
      emitCandidates: false,
      sampleEvery: 1,
      workers: 2,
    });

    expect(stats.gamesProcessed).toBe(3);
    expect(stats.pliesWritten).toBe(202);
    expect(existsSync(join(outDir, '.shards'))).toBe(false);

    const gamesRows = readFileSync(join(outDir, 'games.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    expect(gamesRows).toHaveLength(3);
    const ids = new Set(gamesRows.map((g) => g.game_id));
    expect(ids).toEqual(new Set(['g_000001', 'g_000002', 'g_000003']));

    const pliesCsvLines = readFileSync(join(outDir, 'plies.csv'), 'utf8').trim().split('\n');
    expect(pliesCsvLines).toHaveLength(203); // 1 header + 202 plies
  });
});
