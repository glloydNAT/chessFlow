import { Chess } from 'chess.js';
import { parseUciLine } from '../core/uciParser';
import type { EnginePvLine, EngineSource, EngineTelemetry, PieceColor } from '../types/chess';

export interface SearchParams {
  fen: string;
  movetimeMs?: number;
  depth?: number;
  infinite?: boolean;
  multipv?: number;
}

export interface EngineCallbacks {
  onTelemetry: (telemetry: EngineTelemetry) => void;
  onBestMove?: (uciMove: string, fen: string) => void;
}

export interface EngineClient {
  readonly source: EngineSource;
  connect(): Promise<void>;
  disconnect(): void;
  setOption(name: string, value: string | number | boolean): void;
  startSearch(params: SearchParams): void;
  stop(): void;
  newGame(): void;
}

function pvUciToSan(fen: string, pvUci: string[], limit = 8): string[] {
  const chess = new Chess(fen);
  const out: string[] = [];
  for (let i = 0; i < Math.min(pvUci.length, limit); i++) {
    const uci = pvUci[i];
    if (uci.length < 4) break;
    try {
      const mv = chess.move({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        promotion: uci.length > 4 ? uci[4] : undefined,
      });
      out.push(mv.san);
    } catch {
      break;
    }
  }
  return out;
}

/**
 * Shared UCI protocol state machine for both Stockfish WASM and local UCI bridge engines.
 */
export abstract class BaseUciEngine implements EngineClient {
  abstract readonly source: EngineSource;

  protected callbacks: EngineCallbacks;
  protected telemetry: EngineTelemetry;
  protected activeFen = '';
  protected activeSideToMove: PieceColor = 'w';
  protected currentMultiPv = 1;
  private linesByMultiPv = new Map<number, EnginePvLine>();
  private readyResolvers: Array<() => void> = [];
  private searchSeq = 0;
  private pendingSearch: { seq: number; params: SearchParams } | null = null;
  private awaitingStopBeforeSearch = false;
  private ignoredBestMoves = 0;

  constructor(source: EngineSource, initialName: string, callbacks: EngineCallbacks) {
    this.callbacks = callbacks;
    this.telemetry = {
      ready: false,
      running: false,
      engineName: initialName,
      source,
      lines: [],
      bestMoveUci: null,
      error: null,
    };
  }

  protected abstract sendRaw(command: string): void;
  abstract connect(): Promise<void>;
  abstract disconnect(): void;

  protected emitTelemetry(patch: Partial<EngineTelemetry>): void {
    this.telemetry = { ...this.telemetry, ...patch };
    this.callbacks.onTelemetry(this.telemetry);
  }

  protected waitForReady(): Promise<void> {
    return new Promise((resolve) => {
      this.readyResolvers.push(resolve);
      this.sendRaw('isready');
    });
  }

  protected handleIncomingLine(raw: string): void {
    const line = raw.trim();
    if (!line) return;

    const msg = parseUciLine(line, this.activeSideToMove);
    if (msg.type === 'id' && msg.key === 'name') {
      this.emitTelemetry({ engineName: msg.value });
      return;
    }

    if (msg.type === 'uciok') {
      this.sendRaw('isready');
      return;
    }

    if (msg.type === 'readyok') {
      if (!this.telemetry.ready) {
        this.emitTelemetry({ ready: true, error: null });
      }
      while (this.readyResolvers.length > 0) {
        this.readyResolvers.shift()?.();
      }
      return;
    }

    if (msg.type === 'info') {
      if (!this.telemetry.running || this.awaitingStopBeforeSearch) return;
      const pvSan = pvUciToSan(this.activeFen, msg.line.pvUci);
      this.linesByMultiPv.set(msg.line.multipv, {
        ...msg.line,
        pvSan,
      });
      const sorted = Array.from(this.linesByMultiPv.values()).sort(
        (a, b) => a.multipv - b.multipv,
      );
      this.emitTelemetry({
        lines: sorted,
        bestMoveUci: sorted[0]?.pvUci[0] ?? this.telemetry.bestMoveUci,
      });
      return;
    }

    if (msg.type === 'bestmove') {
      if (this.ignoredBestMoves > 0) {
        this.ignoredBestMoves -= 1;
        return;
      }

      const wasCancelledForNext = this.awaitingStopBeforeSearch;
      this.awaitingStopBeforeSearch = false;

      if (wasCancelledForNext && this.pendingSearch) {
        const next = this.pendingSearch;
        this.pendingSearch = null;
        this.dispatchSearch(next.params);
        return;
      }

      const best = msg.move && msg.move !== '(none)' ? msg.move : null;
      const finishedFen = this.activeFen;
      this.emitTelemetry({ running: false, bestMoveUci: best });
      if (best) {
        this.callbacks.onBestMove?.(best, finishedFen);
      }
    }
  }

  setOption(name: string, value: string | number | boolean): void {
    this.sendRaw(`setoption name ${name} value ${value}`);
  }

  newGame(): void {
    this.stop();
    this.sendRaw('ucinewgame');
    this.sendRaw('isready');
  }

  startSearch(params: SearchParams): void {
    this.searchSeq += 1;
    const seq = this.searchSeq;

    if (this.telemetry.running) {
      this.pendingSearch = { seq, params };
      this.awaitingStopBeforeSearch = true;
      this.sendRaw('stop');
      return;
    }

    this.dispatchSearch(params);
  }

  private dispatchSearch(params: SearchParams): void {
    const multipv = params.multipv ?? 1;
    if (multipv !== this.currentMultiPv) {
      this.currentMultiPv = multipv;
      this.setOption('MultiPV', multipv);
    }

    const parts = params.fen.trim().split(/\s+/);
    this.activeFen = params.fen;
    this.activeSideToMove = parts[1] === 'b' ? 'b' : 'w';
    this.linesByMultiPv.clear();

    this.emitTelemetry({
      running: true,
      lines: [],
      bestMoveUci: null,
      error: null,
    });

    this.sendRaw(`position fen ${params.fen}`);

    if (params.infinite) {
      this.sendRaw('go infinite');
    } else if (params.movetimeMs) {
      this.sendRaw(`go movetime ${params.movetimeMs}`);
    } else {
      this.sendRaw(`go depth ${params.depth ?? 14}`);
    }
  }

  stop(): void {
    this.pendingSearch = null;
    if (this.telemetry.running) {
      if (!this.awaitingStopBeforeSearch) {
        this.ignoredBestMoves += 1;
        this.sendRaw('stop');
      }
      this.awaitingStopBeforeSearch = false;
      this.emitTelemetry({ running: false });
    }
  }
}
