# ChessFlow

An interactive chess analysis, play, and research suite that renders **per-ply heatmaps** of cumulative piece-generated threat and square control, streams large PGN archives through a **headless feature extractor**, and evaluates the role of threat in gameplay with a **Python statistical analysis module**.

## Features

- **Per-Ply Threat & Control Heatmaps**
  - **Cumulative Scope**: Switch between **Per-Ply Spatial** (aggregate piece influence at the selected ply) and **Temporal (Plies 0..N)** (running cumulative square control across the game with configurable decay $\lambda$).
  - **Layer Views**: **Net Balance** (White vs. Black), **White**, **Black**, and **Tension** (contested squares).
  - **Calculation Options**: Toggle **Count (+1)** vs. **Piece Value** weighting, **X-Ray Batteries** (aligned friendly sliders), numeric square badges, heatmap opacity, and a **Blue / Orange** colorblind-safe palette.
  - **Square Inspector**: Hover any square (or right-click to pin) to inspect exact piece-by-piece `attack`, `defend`, and `control` contributors with directional rays drawn on the board.
- **PGN Explorer, What-If Branching & CSV Export**
  - Load `.pgn` files via file picker, drag-and-drop, or raw text paste (single- and multi-game PGN files supported), or explore bundled classic games.
  - Step through plies with the scrubber, move list, keyboard shortcuts, auto-play controls, and a clickable per-ply control & tension sparkline.
  - Play moves directly on the board from any historical ply to create a live variation branch, restore the original PGN line with one click, or export per-ply threat features via **Export Threat CSV**.
- **Engine Integration (Stockfish WASM + Local UCI Bridge)**
  - **Stockfish 17.1 Lite WASM** runs in a browser Web Worker out-of-the-box for **Analyze** mode (evaluation bar, best-move arrow, MultiPV lines) or **Play as White / Play as Black** (adjustable search depth and skill level).
  - **Optional Local UCI Bridge** (`bridge/server.ts`) relays WebSocket UCI commands to any native UCI binary installed on your machine (such as native Stockfish or Leela Chess Zero).
- **Headless PGN Dataset Extractor (`headless/`)**
  - Streams multi-game `.pgn` files line-by-line, extracts Elo headers and `[%clk ...]` clock timestamps, computes per-ply board threat states (`src/core/threatFeatures.ts`) and legal-move counterfactual ranks, and optionally annotates positions/candidates with Stockfish MultiPV & centipawn loss (CPL).
- **Python Statistical Analysis (`analysis/`)**
  - Models move selection (counterfactual percentile tests & McFadden conditional logit), next-ply opponent error/blunder induction (clustered-SE OLS & logistic GLM), and win-probability calibration (`StratifiedGroupKFold`), generating a Markdown report, CSV coefficient tables, and diagnostic PNG plots.

## Screenshots

The walkthrough below follows a game from the opening move through middlegame tactics to the late-game conversion:

### 1. Opening Position — Symmetric Control & Engine Analysis (`Ply 0/33`)

![ChessFlow opening position showing Net Balance heatmap and Stockfish analysis](docs/screenshot4.jpg)

- **Game & PGN Timeline**: Bundled classic game (*Paul Morphy vs Duke Karl / Count Isouard*, Paris Opera) positioned at `Ply 0/33` with the **Per-Ply Control & Tension** sparkline, ply scrubber, playback speed (`1x`), and full move list.
- **Threat & Control Heatmap**: **Cumulative Scope** set to **Per-Ply Spatial**, **Layer View** on **Net Balance** (Black red vs. White blue), **Piece Weighting** on **Count (+1)**, **Heatmap Opacity** at `72%`, and **Square Scores** enabled — showing balanced opening influence (`W Ctrl: 38`, `B Ctrl: 38`, `Net: 0`, `Tension: 0`).
- **Chess Engine (UCI)**: **Stockfish WASM** (`Stockfish 17.1 Lite WASM`) active in **Analyze** mode at **Search Depth 14**, displaying the evaluation bar (`+0.40`), green best-move arrow (`e2 → e4`), and MultiPV candidate lines.

### 2. Middlegame — Flipped Board & Net Balance (`Ply 25/82`)

![ChessFlow middlegame position with flipped board and Net Balance heatmap](docs/screenshot2.jpg)

- **Board Orientation & Move Tracking**: **Flip Board** enabled (Black at the bottom) at `Ply 25/82` (*Donald Byrne vs Robert James Fischer*, Rosenwald Memorial) after `13. bxc3`, with last-move square highlights (`b2`–`c3`) and updated board totals (`W Ctrl: 61`, `B Ctrl: 57`, `Net: +4`, `Tension: 13`).
- **Timeline Sparkline**: The **Per-Ply Control & Tension** chart plots the game's shifting control and contested-square curve with a vertical cursor synced to the current ply.
- **Live Engine Evaluation**: **Stockfish WASM** (**Analyze**, `Depth 14`) updates the evaluation bar (`-1.70`), draws the best-move arrow for `13... Nxe4`, and lists the top MultiPV lines.

### 3. Middlegame — Tension Layer on Contested Squares (`Ply 25/82`)

![ChessFlow middlegame position switched to the Tension layer view](docs/screenshot3.jpg)

- **Layer View: Tension**: Switching **Layer View** from **Net Balance** to **Tension** (`Calm → Contested` amber scale) isolates the `13` squares contested by both sides in the exact same position.
- **Contested Square Scores**: Numeric **Square Scores** switch to `White/Black` attacker counts (for example `3/1` on `d4`, `1/3` on `d5`, and `2/1` on `a6`) so tactical focal points stand out immediately alongside the engine's `13... Nxe4` recommendation.

### 4. Late Game — Control Shift & Conversion (`Ply 52/82`)

![ChessFlow late-game position showing Black control dominance and -5.41 evaluation](docs/screenshot1.jpg)

- **Endgame Control Dominance**: Later in the game (`Ply 52/82` after `26... Rxa2`), the **Per-Ply Spatial** **Net Balance** layer visualizes Black's decisive territorial takeover (`W Ctrl: 37`, `B Ctrl: 62`, `Net: -25`, `Tension: 17`) with last-move highlights on `a4`–`a2`.
- **Sparkline Progression & Engine Depth**: The **Per-Ply Control & Tension** sparkline shows the crossover into Black's favor, while **Stockfish WASM** (`Depth 14`) reports `-5.41` with the best-move arrow pointing to `27. Kh2`.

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
| `npm run extract` | Run the headless PGN threat-feature & UCI dataset extractor |
| `npm test` | Run Vitest unit tests |

## Research Pipeline (Headless Extractor + Python Analysis)

### 1. Headless PGN Extractor (`headless/`)

Extract tidy `games`, `plies`, and `candidates` tables (`.jsonl` and/or `.csv`, gitignored under `out/`) from large `.pgn` archives or the bundled sample games:

```bash
# Quick test on the 3 bundled sample games using bundled Stockfish
npm run extract -- --sample --depth 8 --multipv 4 --emit-candidates --out ./out

# Extract a custom PGN archive with Stockfish MultiPV + CPL + legal-move candidates
npm run extract -- --input path/to/games.pgn --out ./out --emit-candidates --depth 10 --multipv 5

# Fast threat-only extraction without engine evaluation
npm run extract -- --input path/to/games.pgn --out ./out --emit-candidates --no-engine

# Use a native UCI binary instead of bundled Node Stockfish
npm run extract -- --input path/to/games.pgn --out ./out --emit-candidates --engine /usr/local/bin/stockfish

# Parallelize across CPU cores with native Stockfish
npm run extract -- --input path/to/games.pgn --out ./out --emit-candidates --engine /usr/local/bin/stockfish --workers 12 --depth 8
```

**Common CLI flags:** `--max-games <n>`, `--sample-every <k>`, `--workers <n>`, `--threads <n>`, `--hash <mb>`, `--xray`, `--weighting count|value`, `--decay <lambda>`, `--format jsonl|csv|both`.

**Extracted tables:**
- `games.{jsonl,csv}`: game metadata, `white_elo`, `black_elo`, `time_control`, `eco`, `result_score_white`, `total_plies`.
- `plies.{jsonl,csv}`: clock seconds (`[%clk ...]`), `eval_before_white_cp`, `cpl`, `next_ply_cpl`, spatial/temporal control, hanging-piece values, king-zone pressure, unresolved threats, move deltas (`threat_created`, `tension_delta`, `king_zone_delta`), and counterfactual percentile ranks among all legal moves.
- `candidates.{jsonl,csv}` *(with `--emit-candidates`)*: every legal move per ply with threat/control deltas, `is_chosen`, and `engine_mover_cp` / `engine_rank` for MultiPV-scored candidates.

### 2. Python Statistical Analysis (`analysis/`)

Install the package (Python 3.11+):

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -e "./analysis[dev]"
```

Run the automated CLI report and diagnostic charts (gitignored under `reports/`):

```bash
chessflow-analyze --data-dir ./out --report-dir ./reports
```

This outputs `reports/report.md`, CSV coefficient tables, and PNG plots covering:
1. **Counterfactual Move Selection** ([choice_model.py](analysis/chessflow_analysis/choice_model.py)): one-sample percentile rank tests against the `0.50` random baseline and McFadden fixed-effects `ConditionalLogit` over `(game_id, ply)` choice sets.
2. **Opponent Error & Blunder Induction** ([blunder_model.py](analysis/chessflow_analysis/blunder_model.py)): game-clustered OLS on `log1p(next_ply_cpl)` and logistic GLM on `next_ply_is_blunder` ($\text{CPL}_{t+1} \ge 150$).
3. **Win-Probability Calibration** ([outcome_model.py](analysis/chessflow_analysis/outcome_model.py)): `StratifiedGroupKFold` comparison of `eval_cp` alone vs. `eval_cp` + threat/control features (ROC-AUC, log-loss, Brier score).

You can also explore interactively in the starter notebook at [analysis/notebooks/threat_role_exploration.ipynb](analysis/notebooks/threat_role_exploration.ipynb). See [analysis/README.md](analysis/README.md) for more details.

## Repository Structure

```text
chessFlow/
├── src/          # React + TypeScript web UI, board, heatmaps, and shared threatFeatures.ts
├── bridge/       # Optional local WebSocket-to-UCI bridge for native chess engines
├── headless/     # Streaming PGN parser, Node Stockfish/UCI runner, and CLI dataset extractor
├── analysis/     # Python `chessflow-analysis` package, CLI reporter, notebook, and pytest suite
└── docs/         # Walkthrough screenshots
```

## Tests

```bash
npm test                                    # TypeScript / Vitest suite (core + headless)
.venv/bin/pytest analysis/tests -v          # Python statistical analysis tests
```

## Keyboard Shortcuts

- `←` / `→`: Previous / next ply
- `Home` / `End`: Jump to start / end of game
- `Space`: Toggle auto-step playback
- `F`: Flip board orientation
- Right-click square: Pin / unpin square in Square Inspector

## License Note

ChessFlow bundles runtime Stockfish WASM assets via the [`stockfish`](https://www.npmjs.com/package/stockfish) npm package, which is licensed under GPLv3.
