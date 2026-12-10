import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { WebSocketServer, type WebSocket } from 'ws';

const PORT = Number(process.env.CHESSFLOW_BRIDGE_PORT || 8765);
const HOST = process.env.CHESSFLOW_BRIDGE_HOST || '127.0.0.1';

type ClientMessage =
  | { type: 'launch'; path: string }
  | { type: 'uci'; command: string }
  | { type: 'quit' };

const wss = new WebSocketServer({ host: HOST, port: PORT });

console.log(`[chessflow-bridge] Listening on ws://${HOST}:${PORT}`);

function sendJson(ws: WebSocket, payload: unknown): void {
  if (ws.readyState === ws.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

wss.on('connection', (ws) => {
  let proc: ChildProcessWithoutNullStreams | null = null;
  let stdoutBuffer = '';

  const killEngine = () => {
    if (!proc) return;
    try {
      proc.stdin.write('quit\n');
    } catch {
      // ignore
    }
    try {
      proc.kill('SIGTERM');
    } catch {
      // ignore
    }
    proc = null;
    stdoutBuffer = '';
  };

  ws.on('message', (raw) => {
    let msg: ClientMessage;
    try {
      msg = JSON.parse(raw.toString()) as ClientMessage;
    } catch {
      sendJson(ws, { type: 'error', message: 'Invalid JSON payload.' });
      return;
    }

    if (msg.type === 'launch') {
      const binaryPath = (msg.path ?? '').trim();
      if (!binaryPath) {
        sendJson(ws, { type: 'error', message: 'Engine binary path cannot be empty.' });
        return;
      }

      killEngine();
      try {
        proc = spawn(binaryPath, [], { stdio: ['pipe', 'pipe', 'pipe'] });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        sendJson(ws, { type: 'error', message: `Failed to spawn "${binaryPath}": ${message}` });
        return;
      }

      proc.on('error', (err) => {
        sendJson(ws, {
          type: 'error',
          message: `Engine error for "${binaryPath}": ${err.message}`,
        });
        proc = null;
      });

      proc.stdout.on('data', (chunk: Buffer) => {
        stdoutBuffer += chunk.toString('utf8');
        const lines = stdoutBuffer.split(/\r?\n/);
        stdoutBuffer = lines.pop() ?? '';
        for (const line of lines) {
          if (line.trim()) {
            sendJson(ws, { type: 'uci', line });
          }
        }
      });

      proc.stderr.on('data', (chunk: Buffer) => {
        const text = chunk.toString('utf8').trim();
        if (text) {
          sendJson(ws, { type: 'error', message: text });
        }
      });

      proc.on('exit', (code) => {
        sendJson(ws, { type: 'exit', code });
        proc = null;
      });

      sendJson(ws, { type: 'launched', path: binaryPath });
      return;
    }

    if (msg.type === 'uci') {
      if (!proc) {
        sendJson(ws, { type: 'error', message: 'No engine process is currently running.' });
        return;
      }
      proc.stdin.write(`${msg.command}\n`);
      return;
    }

    if (msg.type === 'quit') {
      killEngine();
    }
  });

  ws.on('close', () => {
    killEngine();
  });
});

process.on('SIGINT', () => {
  wss.close(() => process.exit(0));
});
process.on('SIGTERM', () => {
  wss.close(() => process.exit(0));
});
