import { createWriteStream, mkdirSync, type WriteStream } from 'node:fs';
import { join } from 'node:path';
import { computeGameHeatmaps } from '../src/core/heatmap';
import { parsePgnGame } from '../src/core/pgn';
import {
  countUnresolvedThreats,
  evaluateLegalMoveThreats,
  extractBoardThreatState,
} from '../src/core/threatFeatures';
import { SAMPLE_PGNS } from '../src/data/samplePgns';
import type { WeightingMode } from '../src/types/chess';
import {
  HeadlessUciEngine,
  scoreToMoverCp,
  scoreToWhiteCp,
} from './HeadlessUciEngine';
import {
  parseClockSeconds,
  parseEloHeader,
  parseResultScoreWhite,
  streamPgnGames,
} from './pgnStream';

export type OutputFormat = 'jsonl' | 'csv' | 'both';

export interface ExtractConfig {
  inputPath?: string;
  useSample: boolean;
  outDir: string;
  format: OutputFormat;
  maxGames: number;
  depth: number;
  movetimeMs?: number;
  multipv: number;
  enginePath?: string;
  noEngine: boolean;
  includeXray: boolean;
  weighting: WeightingMode;
  decay: number;
  emitCandidates: boolean;
  sampleEvery: number;
}

export function parseCliArgs(argv: string[]): ExtractConfig {
  const cfg: ExtractConfig = {
    useSample: false,
    outDir: './out',
    format: 'both',
    maxGames: Number.POSITIVE_INFINITY,
    depth: 10,
    multipv: 5,
    noEngine: false,
    includeXray: false,
    weighting: 'count',
    decay: 1.0,
    emitCandidates: false,
    sampleEvery: 1,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--input' && argv[i + 1]) cfg.inputPath = argv[++i];
    else if (arg === '--sample') cfg.useSample = true;
    else if (arg === '--out' && argv[i + 1]) cfg.outDir = argv[++i];
    else if (arg === '--format' && argv[i + 1]) {
      const f = argv[++i];
      if (f === 'jsonl' || f === 'csv' || f === 'both') cfg.format = f;
    } else if (arg === '--max-games' && argv[i + 1]) cfg.maxGames = Number(argv[++i]);
    else if (arg === '--depth' && argv[i + 1]) cfg.depth = Number(argv[++i]);
    else if (arg === '--movetime' && argv[i + 1]) cfg.movetimeMs = Number(argv[++i]);
    else if (arg === '--multipv' && argv[i + 1]) cfg.multipv = Number(argv[++i]);
    else if (arg === '--engine' && argv[i + 1]) cfg.enginePath = argv[++i];
    else if (arg === '--no-engine') cfg.noEngine = true;
    else if (arg === '--xray') cfg.includeXray = true;
    else if (arg === '--weighting' && argv[i + 1]) {
      const w = argv[++i];
      if (w === 'count' || w === 'value') cfg.weighting = w;
    } else if (arg === '--decay' && argv[i + 1]) cfg.decay = Number(argv[++i]);
    else if (arg === '--emit-candidates') cfg.emitCandidates = true;
    else if (arg === '--sample-every' && argv[i + 1]) {
      cfg.sampleEvery = Math.max(1, Number(argv[++i]));
    }
  }

  return cfg;
}

function escapeCsvCell(val: unknown): string {
  if (val === null || val === undefined) return '';
  const str = String(val);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

class TableWriter {
  private jsonlStream?: WriteStream;
  private csvStream?: WriteStream;
  private columns: string[] | null = null;

  constructor(outDir: string, name: string, format: OutputFormat) {
    if (format === 'jsonl' || format === 'both') {
      this.jsonlStream = createWriteStream(join(outDir, `${name}.jsonl`), {
        encoding: 'utf8',
      });
    }
    if (format === 'csv' || format === 'both') {
      this.csvStream = createWriteStream(join(outDir, `${name}.csv`), {
        encoding: 'utf8',
      });
    }
  }

  writeRow(row: Record<string, unknown>): void {
    if (this.jsonlStream) {
      this.jsonlStream.write(`${JSON.stringify(row)}\n`);
    }
    if (this.csvStream) {
      if (!this.columns) {
        this.columns = Object.keys(row);
        this.csvStream.write(`${this.columns.join(',')}\n`);
      }
      const line = this.columns.map((col) => escapeCsvCell(row[col])).join(',');
      this.csvStream.write(`${line}\n`);
    }
  }

  async close(): Promise<void> {
    const closers: Array<Promise<void>> = [];
    for (const s of [this.jsonlStream, this.csvStream]) {
      if (s) {
        closers.push(new Promise((res) => s.end(() => res())));
      }
    }
    await Promise.all(closers);
  }
}

export interface ExtractStats {
  gamesProcessed: number;
  pliesWritten: number;
  candidatesWritten: number;
}

export async function runExtraction(cfg: ExtractConfig): Promise<ExtractStats> {
  if (!cfg.inputPath && !cfg.useSample) {
    throw new Error('Provide --input <file.pgn> or --sample');
  }

  mkdirSync(cfg.outDir, { recursive: true });

  const gamesWriter = new TableWriter(cfg.outDir, 'games', cfg.format);
  const pliesWriter = new TableWriter(cfg.outDir, 'plies', cfg.format);
  const candidatesWriter = cfg.emitCandidates
    ? new TableWriter(cfg.outDir, 'candidates', cfg.format)
    : null;

  let engine: HeadlessUciEngine | null = null;
  if (!cfg.noEngine) {
    engine = new HeadlessUciEngine(cfg.enginePath);
    const engineName = await engine.init();
    console.log(`[chessflow-extract] Engine ready: ${engineName}`);
  }

  const heatmapOpts = {
    weighting: cfg.weighting,
    includeXray: cfg.includeXray,
    temporalDecay: cfg.decay,
  };

  let gamesProcessed = 0;
  let pliesWritten = 0;
  let candidatesWritten = 0;

  async function* rawGameSource(): AsyncGenerator<string> {
    if (cfg.inputPath) {
      yield* streamPgnGames(cfg.inputPath);
    } else {
      for (const sample of SAMPLE_PGNS) {
        yield sample.pgn;
      }
    }
  }

  try {
    for await (const rawPgn of rawGameSource()) {
      if (gamesProcessed >= cfg.maxGames) break;

      let game;
      try {
        game = parsePgnGame(rawPgn, gamesProcessed);
      } catch {
        continue;
      }
      if (game.plies.length <= 1) continue;

      const gameId = `g_${String(gamesProcessed + 1).padStart(6, '0')}`;
      const whiteElo = parseEloHeader(game.headers.WhiteElo);
      const blackElo = parseEloHeader(game.headers.BlackElo);
      const resultScoreWhite = parseResultScoreWhite(game.headers.Result);

      gamesWriter.writeRow({
        game_id: gameId,
        event: game.headers.Event ?? '',
        date: game.headers.Date ?? '',
        white: game.headers.White ?? '',
        black: game.headers.Black ?? '',
        white_elo: whiteElo,
        black_elo: blackElo,
        elo_diff:
          whiteElo !== null && blackElo !== null ? whiteElo - blackElo : null,
        time_control: game.headers.TimeControl ?? '',
        eco: game.headers.ECO ?? '',
        result: game.headers.Result ?? '*',
        result_score_white: resultScoreWhite,
        total_plies: game.plies.length - 1,
      });

      const { spatial, temporal } = computeGameHeatmaps(game.plies, heatmapOpts);
      const plyRows: Array<Record<string, unknown>> = [];

      if (engine) {
        await engine.newGame();
      }

      for (let t = 1; t < game.plies.length; t++) {
        if ((t - 1) % cfg.sampleEvery !== 0) continue;

        const beforeNode = game.plies[t - 1];
        const afterNode = game.plies[t];
        const mover = beforeNode.turn;
        const moverElo = mover === 'w' ? whiteElo : blackElo;
        const oppElo = mover === 'w' ? blackElo : whiteElo;

        const beforeState = extractBoardThreatState(
          beforeNode.fen,
          spatial[t - 1],
          temporal[t - 1],
        );
        const afterState = extractBoardThreatState(
          afterNode.fen,
          spatial[t],
          temporal[t],
        );

        const unresolvedThreats = countUnresolvedThreats(
          beforeNode.fen,
          spatial[t - 1],
          afterNode.fen,
          spatial[t],
          mover,
        );

        const choiceSummary = evaluateLegalMoveThreats(
          beforeNode.fen,
          afterNode.uci ?? '',
          { weighting: cfg.weighting, includeXray: cfg.includeXray },
        );
        const chosenCand = choiceSummary.candidates.find((c) => c.isChosen);

        let evalBeforeWhiteCp: number | null = null;
        let evalAfterWhiteCp: number | null = null;
        let cpl: number | null = null;
        let bestMoveUci: string | null = null;

        const candEvalByUci = new Map<string, { moverCp: number; rank: number }>();

        if (engine) {
          const beforeEval = await engine.evaluatePosition(beforeNode.fen, {
            depth: cfg.depth,
            movetimeMs: cfg.movetimeMs,
            multipv: cfg.multipv,
          });
          bestMoveUci = beforeEval.bestMoveUci;

          for (let r = 0; r < beforeEval.lines.length; r++) {
            const line = beforeEval.lines[r];
            const firstMove = line.pvUci[0];
            if (firstMove) {
              candEvalByUci.set(firstMove, {
                moverCp: scoreToMoverCp(line.score, mover),
                rank: line.multipv,
              });
            }
          }

          const topLine = beforeEval.lines[0];
          if (topLine) {
            evalBeforeWhiteCp = scoreToWhiteCp(topLine.score);
          }

          const matchedCand = afterNode.uci ? candEvalByUci.get(afterNode.uci) : undefined;
          if (matchedCand && topLine) {
            const bestMoverCp = scoreToMoverCp(topLine.score, mover);
            cpl = Math.max(0, bestMoverCp - matchedCand.moverCp);
            evalAfterWhiteCp = mover === 'w' ? matchedCand.moverCp : -matchedCand.moverCp;
          } else if (!afterNode.isCheckmate && !afterNode.isStalemate) {
            // Actual move wasn't in top-N MultiPV: run single-PV eval on resulting FEN
            const afterEval = await engine.evaluatePosition(afterNode.fen, {
              depth: cfg.depth,
              movetimeMs: cfg.movetimeMs,
              multipv: 1,
            });
            const afterTop = afterEval.lines[0];
            if (afterTop && topLine) {
              evalAfterWhiteCp = scoreToWhiteCp(afterTop.score);
              const bestMoverCp = scoreToMoverCp(topLine.score, mover);
              const actualMoverCp = mover === 'w' ? evalAfterWhiteCp : -evalAfterWhiteCp;
              cpl = Math.max(0, bestMoverCp - actualMoverCp);
            }
          } else if (afterNode.isCheckmate && topLine) {
            evalAfterWhiteCp = mover === 'w' ? 10000 : -10000;
            cpl = 0;
          } else if (afterNode.isStalemate) {
            evalAfterWhiteCp = 0;
            if (topLine) {
              cpl = Math.max(0, scoreToMoverCp(topLine.score, mover));
            }
          }
        }

        const sign = mover === 'w' ? 1 : -1;
        const pressureOnOppKingAfter =
          mover === 'w' ? afterState.pressureOnBlackKing : afterState.pressureOnWhiteKing;

        const row: Record<string, unknown> = {
          game_id: gameId,
          ply: t,
          move_number: afterNode.moveNumber,
          mover_color: mover,
          mover_elo: moverElo,
          opp_elo: oppElo,
          san: afterNode.san,
          uci: afterNode.uci,
          clock_sec: parseClockSeconds(afterNode.comment),
          phase: afterState.phase,
          non_pawn_material: afterState.nonPawnMaterial,
          is_capture: chosenCand?.isCapture ? 1 : 0,
          is_check: afterNode.inCheck ? 1 : 0,
          is_checkmate: afterNode.isCheckmate ? 1 : 0,
          result_score_white: resultScoreWhite,
          result_score_mover:
            resultScoreWhite === null
              ? null
              : mover === 'w'
                ? resultScoreWhite
                : 1 - resultScoreWhite,
          eval_before_white_cp: evalBeforeWhiteCp,
          eval_after_white_cp: evalAfterWhiteCp,
          eval_before_mover_cp:
            evalBeforeWhiteCp === null ? null : evalBeforeWhiteCp * sign,
          best_move_uci: bestMoveUci,
          is_best_move: bestMoveUci && afterNode.uci ? (bestMoveUci === afterNode.uci ? 1 : 0) : null,
          cpl,
          next_ply_cpl: null,
          // Board threat states (before -> after)
          white_control: afterState.whiteControl,
          black_control: afterState.blackControl,
          net_control_white: afterState.netControl,
          net_control_mover: afterState.netControl * sign,
          board_tension: afterState.totalTension,
          contested_squares: afterState.contestedSquares,
          center_net_mover: afterState.centerNetControl * sign,
          center_tension: afterState.centerTension,
          mover_control_entropy:
            mover === 'w'
              ? afterState.whiteControlEntropy
              : afterState.blackControlEntropy,
          opp_control_entropy:
            mover === 'w'
              ? afterState.blackControlEntropy
              : afterState.whiteControlEntropy,
          pressure_on_opp_king: pressureOnOppKingAfter,
          net_king_pressure_mover: afterState.netKingPressureDiff * sign,
          attack_value_by_mover:
            mover === 'w'
              ? afterState.attackValueByWhite
              : afterState.attackValueByBlack,
          hanging_value_of_opp:
            mover === 'w'
              ? afterState.hangingValueOfBlack
              : afterState.hangingValueOfWhite,
          hanging_value_of_mover:
            mover === 'w'
              ? afterState.hangingValueOfWhite
              : afterState.hangingValueOfBlack,
          unresolved_threats_ignored: unresolvedThreats,
          cum_net_control_white: afterState.cumNetControl,
          cum_tension: afterState.cumTension,
          // Move-delta & counterfactual features
          threat_created: chosenCand?.threatCreated ?? 0,
          attack_value_delta: chosenCand?.attackValueDelta ?? 0,
          hanging_value_delta: chosenCand?.hangingValueDelta ?? 0,
          tension_delta: chosenCand?.tensionDelta ?? 0,
          king_zone_delta: chosenCand?.kingZoneDelta ?? 0,
          legal_move_count: choiceSummary.legalMoveCount,
          chosen_threat_pct_rank: choiceSummary.chosenThreatPctRank,
          chosen_tension_pct_rank: choiceSummary.chosenTensionPctRank,
          chosen_king_zone_pct_rank: choiceSummary.chosenKingZonePctRank,
          cand_mean_threat_created: choiceSummary.meanThreatCreated,
          cand_max_threat_created: choiceSummary.maxThreatCreated,
          cand_std_threat_created: choiceSummary.stdThreatCreated,
        };

        plyRows.push(row);

        if (candidatesWriter) {
          for (const cand of choiceSummary.candidates) {
            const evalInfo = candEvalByUci.get(cand.uci);
            candidatesWriter.writeRow({
              game_id: gameId,
              ply: t,
              mover_color: mover,
              mover_elo: moverElo,
              clock_sec: row.clock_sec,
              phase: beforeState.phase,
              uci: cand.uci,
              san: cand.san,
              is_chosen: cand.isChosen ? 1 : 0,
              is_capture: cand.isCapture ? 1 : 0,
              is_check: cand.isCheck ? 1 : 0,
              threat_created: cand.threatCreated,
              attack_value_delta: cand.attackValueDelta,
              hanging_value_delta: cand.hangingValueDelta,
              tension_delta: cand.tensionDelta,
              king_zone_delta: cand.kingZoneDelta,
              center_control_delta: cand.centerControlDelta,
              net_control_delta: cand.netControlDelta,
              after_tension: cand.afterTension,
              after_pressure_on_opp_king: cand.afterPressureOnOppKing,
              engine_mover_cp:
                evalInfo?.moverCp ?? (cand.isChosen && evalAfterWhiteCp !== null ? evalAfterWhiteCp * sign : null),
              engine_rank: evalInfo?.rank ?? null,
            });
            candidatesWritten += 1;
          }
        }
      }

      // Populate next_ply_cpl when consecutive plies are present
      for (let i = 0; i < plyRows.length - 1; i++) {
        const curr = plyRows[i];
        const next = plyRows[i + 1];
        if (Number(next.ply) === Number(curr.ply) + 1) {
          curr.next_ply_cpl = next.cpl;
        }
      }

      for (const row of plyRows) {
        pliesWriter.writeRow(row);
        pliesWritten += 1;
      }

      gamesProcessed += 1;
    }
  } finally {
    await engine?.quit();
    await gamesWriter.close();
    await pliesWriter.close();
    if (candidatesWriter) await candidatesWriter.close();
  }

  return { gamesProcessed, pliesWritten, candidatesWritten };
}

// Run as CLI if executed directly
const isDirectCli =
  process.argv[1] &&
  (process.argv[1].endsWith('extract.ts') || process.argv[1].endsWith('extract.js'));

if (isDirectCli) {
  const cfg = parseCliArgs(process.argv.slice(2));
  runExtraction(cfg)
    .then((stats) => {
      console.log(
        `[chessflow-extract] Done: ${stats.gamesProcessed} games, ${stats.pliesWritten} plies, ${stats.candidatesWritten} candidates -> ${cfg.outDir}`,
      );
    })
    .catch((err) => {
      console.error('[chessflow-extract] Failed:', err);
      process.exit(1);
    });
}
