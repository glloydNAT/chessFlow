import { BaseUciEngine, type EngineCallbacks } from './EngineClient';

export class WasmEngine extends BaseUciEngine {
  readonly source = 'wasm' as const;
  private worker: Worker | null = null;
  private buffer = '';

  constructor(callbacks: EngineCallbacks) {
    super('wasm', 'Stockfish 17.1 WASM', callbacks);
  }

  async connect(): Promise<void> {
    if (this.worker) return;

    await new Promise<void>((resolve, reject) => {
      try {
        const worker = new Worker('/stockfish/stockfish.js');
        this.worker = worker;

        const onInitTimeout = window.setTimeout(() => {
          reject(new Error('Stockfish WASM worker timed out during initialization.'));
        }, 15000);

        worker.onmessage = (event: MessageEvent<string>) => {
          const text = typeof event.data === 'string' ? event.data : String(event.data ?? '');
          this.buffer += text + '\n';
          const lines = this.buffer.split(/\r?\n/);
          this.buffer = lines.pop() ?? '';
          for (const line of lines) {
            if (line.trim() === 'readyok') {
              window.clearTimeout(onInitTimeout);
              resolve();
            }
            this.handleIncomingLine(line);
          }
        };

        worker.onerror = (err) => {
          window.clearTimeout(onInitTimeout);
          const msg = err.message || 'Stockfish WASM worker failed to load.';
          this.emitTelemetry({ ready: false, running: false, error: msg });
          reject(new Error(msg));
        };

        worker.postMessage('uci');
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        this.emitTelemetry({ ready: false, running: false, error: message });
        reject(err);
      }
    });
  }

  protected sendRaw(command: string): void {
    this.worker?.postMessage(command);
  }

  disconnect(): void {
    this.stop();
    if (this.worker) {
      try {
        this.worker.postMessage('quit');
        this.worker.terminate();
      } catch {
        // ignore termination cleanup
      }
      this.worker = null;
    }
    this.emitTelemetry({ ready: false, running: false });
  }
}
