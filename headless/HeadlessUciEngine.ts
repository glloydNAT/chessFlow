import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseUciLine } from '../src/core/uciParser';
import type { EnginePvLine, EngineScore, PieceColor } from '../src/types/chess';

const __dirname = dirname(fileURLToPath(import.meta.url));

export interface HeadlessEvalResult {
  bestMoveUci: string | null;
  lines: EnginePvLine[];
}

export function scoreToWhiteCp(score: EngineScore): number {
  if (score.type === 'cp') return score.value;
  const sign = score.value >= 0 ? 1 : -1;
  return sign * (10000 - Math.min(99, Math.abs(score.value)) * 10);
}

export function scoreToMoverCp(score: EngineScore, mover: PieceColor): number {
  const whiteCp = scoreToWhiteCp(score);
  return mover === 'w' ? whiteCp : -whiteCp;
}

export function getBundledStockfishPath(): string {
  return resolve(
    __dirname,
    '../node_modules/stockfish/src/stockfish-17.1-lite-single-03e3232.js',
  );
}

export interface UciEngineOptions {
  threads?: number;
  hashMb?: number;
}

/**
 * Headless Node UCI engine controller supporting either a native UCI binary
 * or the bundled Stockfish 17.1 Lite JS/WASM package.
 */
export class HeadlessUciEngine {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private buffer = '';
  private lineWaiters: Array<(line: string) => void> = [];
  private binaryPath: string | undefined;
  private uciOptions: UciEngineOptions;
  private currentMultiPv = 1;

  constructor(binaryPath?: string, uciOptions: UciEngineOptions = {}) {
    this.binaryPath = binaryPath;
    this.uciOptions = uciOptions;
  }

  async init(): Promise<string> {
    if (this.proc) return 'already-initialized';

    if (this.binaryPath) {
      this.proc = spawn(this.binaryPath, [], { stdio: ['pipe', 'pipe', 'pipe'] });
    } else {
      const stockfishJs = getBundledStockfishPath();
      if (!existsSync(stockfishJs)) {
        throw new Error(`Bundled Stockfish script not found at ${stockfishJs}`);
      }
      this.proc = spawn(process.execPath, [stockfishJs], {
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    }

    this.proc.stdout.on('data', (chunk: Buffer) => {
      this.buffer += chunk.toString('utf8');
      const lines = this.buffer.split(/\r?\n/);
      this.buffer = lines.pop() ?? '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        for (const waiter of [...this.lineWaiters]) {
          waiter(trimmed);
        }
      }
    });

    this.proc.on('error', (err) => {
      throw new Error(`UCI engine error: ${err.message}`);
    });

    let engineName = this.binaryPath || 'Stockfish 17.1 Lite (Node)';
    await this.sendAndWaitFor('uci', (line) => {
      if (line.startsWith('id name ')) {
        engineName = line.slice(8).trim();
      }
      return line === 'uciok';
    });
    if (this.uciOptions.threads && this.uciOptions.threads > 0) {
      this.sendRaw(`setoption name Threads value ${Math.round(this.uciOptions.threads)}`);
    }
    if (this.uciOptions.hashMb && this.uciOptions.hashMb > 0) {
      this.sendRaw(`setoption name Hash value ${Math.round(this.uciOptions.hashMb)}`);
    }
    await this.sendAndWaitFor('isready', (line) => line === 'readyok');
    return engineName;
  }

  private sendRaw(cmd: string): void {
    this.proc?.stdin.write(`${cmd}\n`);
  }

  private sendAndWaitFor(
    cmd: string,
    predicate: (line: string) => boolean,
    timeoutMs = 30000,
  ): Promise<string[]> {
    return new Promise((resolvePromise, reject) => {
      const collected: string[] = [];
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error(`Timed out waiting for UCI response to "${cmd}"`));
      }, timeoutMs);

      const onLine = (line: string) => {
        collected.push(line);
        if (predicate(line)) {
          cleanup();
          resolvePromise(collected);
        }
      };

      const cleanup = () => {
        clearTimeout(timer);
        const idx = this.lineWaiters.indexOf(onLine);
        if (idx !== -1) this.lineWaiters.splice(idx, 1);
      };

      this.lineWaiters.push(onLine);
      this.sendRaw(cmd);
    });
  }

  async newGame(): Promise<void> {
    this.sendRaw('ucinewgame');
    await this.sendAndWaitFor('isready', (line) => line === 'readyok');
  }

  async evaluatePosition(
    fen: string,
    opts: { depth?: number; movetimeMs?: number; multipv?: number },
  ): Promise<HeadlessEvalResult> {
    const multipv = Math.max(1, opts.multipv ?? 1);
    if (multipv !== this.currentMultiPv) {
      this.currentMultiPv = multipv;
      this.sendRaw(`setoption name MultiPV value ${multipv}`);
      await this.sendAndWaitFor('isready', (line) => line === 'readyok');
    }

    const sideToMove: PieceColor = fen.trim().split(/\s+/)[1] === 'b' ? 'b' : 'w';
    this.sendRaw(`position fen ${fen}`);

    const goCmd = opts.movetimeMs
      ? `go movetime ${opts.movetimeMs}`
      : `go depth ${opts.depth ?? 10}`;

    const rawLines = await this.sendAndWaitFor(goCmd, (line) =>
      line.startsWith('bestmove '),
    );

    const byMultiPv = new Map<number, EnginePvLine>();
    let bestMoveUci: string | null = null;

    for (const raw of rawLines) {
      const parsed = parseUciLine(raw, sideToMove);
      if (parsed.type === 'info') {
        byMultiPv.set(parsed.line.multipv, parsed.line);
      } else if (parsed.type === 'bestmove') {
        bestMoveUci = parsed.move && parsed.move !== '(none)' ? parsed.move : null;
      }
    }

    const lines = Array.from(byMultiPv.values()).sort((a, b) => a.multipv - b.multipv);
    return { bestMoveUci, lines };
  }

  async quit(): Promise<void> {
    if (!this.proc) return;
    try {
      this.sendRaw('quit');
      this.proc.kill('SIGTERM');
    } catch {
      // ignore
    }
    this.proc = null;
  }
}
