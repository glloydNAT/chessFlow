# ChessFlow

An interactive chess analysis and play web app that renders **per-ply heatmaps** of cumulative piece-generated threat and square control for both sides, paired with PGN exploration and UCI chess engine integration.

## Features

- **Per-Ply Threat & Control Heatmaps**
  - **Cumulative Scope**: Switch between **Per-Ply Spatial** (aggregate piece influence at the selected ply) and **Temporal (Plies 0..N)** (running cumulative square control across the game with configurable decay $\lambda$).
  - **Layer Views**: **Net Balance** (White vs. Black), **White**, **Black**, and **Tension** (contested squares).
  - **Calculation Options**: Toggle **Count (+1)** vs. **Piece Value** weighting, **X-Ray Batteries** (aligned friendly sliders), numeric square badges, heatmap opacity, and a **Blue / Orange** colorblind-safe palette.
  - **Square Inspector**: Hover any square (or right-click to pin) to inspect exact piece-by-piece `attack`, `defend`, and `control` contributors with directional rays drawn on the board.
- **PGN Explorer & What-If Branching**
  - Load `.pgn` files via file picker, drag-and-drop, or raw text paste (single- and multi-game PGN files supported), or explore bundled classic games.
  - Step through plies with the scrubber, move list, keyboard shortcuts, auto-play controls, and a clickable per-ply control & tension sparkline.
  - Play moves directly on the board from any historical ply to create a live variation branch, or restore the original PGN line with one click.
- **Engine Integration (Stockfish WASM + Local UCI Bridge)**
  - **Stockfish 17.1 Lite WASM** runs in a browser Web Worker out-of-the-box for **Analyze** mode (evaluation bar, best-move arrow, MultiPV lines) or **Play as White / Play as Black** (adjustable search depth and skill level).
  - **Optional Local UCI Bridge** (`bridge/server.ts`) relays WebSocket UCI commands to any native UCI binary installed on your machine (such as native Stockfish or Leela Chess Zero).

## Quick Start

Requires Node.js 20+ and npm.

```bash
npm install
npm run dev
```

Open the local URL printed by Vite (typically `http://localhost:5173`).

> **Note:** On `dev` and `build`, `vite.config.ts` automatically copies the Stockfish WASM worker assets from `node_modules/stockfish/src/` into `public/stockfish/` (gitignored).

### Using a Local Native UCI Engine (Optional)

Run the WebSocket bridge alongside the frontend:

```bash
npm run dev:full
```

Or run the bridge standalone (`CHESSFLOW_BRIDGE_PORT=8765` by default):

```bash
npm run bridge
```

Then switch **Engine Backend** to **Local UCI Bridge** in the UI, enter your local binary path (for example `/opt/homebrew/bin/stockfish`), and click **Connect Engine**.

## Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start the Vite development server |
| `npm run bridge` | Start the local WebSocket-to-UCI engine bridge |
| `npm run dev:full` | Run both `dev` and `bridge` concurrently |
| `npm run build` | Type-check (`tsc --noEmit`) and build production bundle |
| `npm test` | Run Vitest unit tests |

## Keyboard Shortcuts

- `←` / `→`: Previous / next ply
- `Home` / `End`: Jump to start / end of game
- `Space`: Toggle auto-step playback
- `F`: Flip board orientation
- Right-click square: Pin / unpin square in Square Inspector

## License Note

ChessFlow bundles runtime Stockfish WASM assets via the [`stockfish`](https://www.npmjs.com/package/stockfish) npm package, which is licensed under GPLv3.
