import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

function stockfishAssetsPlugin(): Plugin {
  const ensureAssets = () => {
    const srcDir = resolve(__dirname, 'node_modules/stockfish/src');
    const outDir = resolve(__dirname, 'public/stockfish');
    const jsSrc = resolve(srcDir, 'stockfish-17.1-lite-single-03e3232.js');
    const wasmSrc = resolve(srcDir, 'stockfish-17.1-lite-single-03e3232.wasm');
    const jsDest = resolve(outDir, 'stockfish.js');
    const wasmDest = resolve(outDir, 'stockfish.wasm');

    if (!existsSync(jsSrc) || !existsSync(wasmSrc)) return;
    mkdirSync(outDir, { recursive: true });
    if (!existsSync(jsDest)) copyFileSync(jsSrc, jsDest);
    if (!existsSync(wasmDest)) copyFileSync(wasmSrc, wasmDest);
  };

  return {
    name: 'chessflow-stockfish-assets',
    buildStart() {
      ensureAssets();
    },
    configureServer() {
      ensureAssets();
    },
  };
}

export default defineConfig({
  plugins: [react(), stockfishAssetsPlugin()],
});
