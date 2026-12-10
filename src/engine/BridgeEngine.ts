import { BaseUciEngine, type EngineCallbacks } from './EngineClient';

export interface BridgeEngineConfig {
  wsUrl: string;
  binaryPath: string;
}

type BridgeServerMessage =
  | { type: 'launched'; path: string }
  | { type: 'uci'; line: string }
  | { type: 'exit'; code: number | null }
  | { type: 'error'; message: string };

export class BridgeEngine extends BaseUciEngine {
  readonly source = 'bridge' as const;
  private socket: WebSocket | null = null;
  private config: BridgeEngineConfig;

  constructor(config: BridgeEngineConfig, callbacks: EngineCallbacks) {
    super('bridge', `Local UCI (${config.binaryPath})`, callbacks);
    this.config = config;
  }

  async connect(): Promise<void> {
    this.disconnect();

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const ws = new WebSocket(this.config.wsUrl);
      this.socket = ws;

      const timeout = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(
            new Error(
              `Timed out connecting to local UCI bridge at ${this.config.wsUrl}. Run "npm run bridge" first.`,
            ),
          );
        }
      }, 6000);

      ws.onopen = () => {
        ws.send(JSON.stringify({ type: 'launch', path: this.config.binaryPath }));
      };

      ws.onmessage = (event) => {
        let payload: BridgeServerMessage;
        try {
          payload = JSON.parse(String(event.data)) as BridgeServerMessage;
        } catch {
          return;
        }

        if (payload.type === 'launched') {
          ws.send(JSON.stringify({ type: 'uci', command: 'uci' }));
          return;
        }

        if (payload.type === 'uci') {
          if (payload.line.trim() === 'readyok' && !settled) {
            settled = true;
            window.clearTimeout(timeout);
            resolve();
          }
          this.handleIncomingLine(payload.line);
          return;
        }

        if (payload.type === 'error') {
          this.emitTelemetry({ ready: false, running: false, error: payload.message });
          if (!settled) {
            settled = true;
            window.clearTimeout(timeout);
            reject(new Error(payload.message));
          }
          return;
        }

        if (payload.type === 'exit') {
          this.emitTelemetry({
            ready: false,
            running: false,
            error: `Engine process exited (code ${payload.code ?? 'unknown'}).`,
          });
        }
      };

      ws.onerror = () => {
        const msg = `Could not reach local UCI bridge at ${this.config.wsUrl}. Start it with "npm run bridge".`;
        this.emitTelemetry({ ready: false, running: false, error: msg });
        if (!settled) {
          settled = true;
          window.clearTimeout(timeout);
          reject(new Error(msg));
        }
      };

      ws.onclose = () => {
        this.emitTelemetry({ ready: false, running: false });
      };
    });
  }

  protected sendRaw(command: string): void {
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify({ type: 'uci', command }));
    }
  }

  disconnect(): void {
    if (this.socket) {
      try {
        if (this.socket.readyState === WebSocket.OPEN) {
          this.socket.send(JSON.stringify({ type: 'quit' }));
        }
        this.socket.close();
      } catch {
        // ignore close errors
      }
      this.socket = null;
    }
    this.emitTelemetry({ ready: false, running: false });
  }
}
