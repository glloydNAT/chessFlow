import { ArrowUpDown, FilePlus2, FolderOpen } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { ChessBoard } from './components/ChessBoard';
import { EnginePanel } from './components/EnginePanel';
import { HeatmapControls } from './components/HeatmapControls';
import { MoveListPanel } from './components/MoveListPanel';
import { PgnLoaderModal } from './components/PgnLoaderModal';
import { SquareInspector } from './components/SquareInspector';
import { computeGameHeatmaps } from './core/heatmap';
import {
  applyMoveAtPly,
  createBlankGame,
  exportGameToPgn,
  parsePgnCollection,
} from './core/pgn';
import { buildGameThreatCsv } from './core/threatFeatures';
import { formatEngineScore, scoreToWhitePercent } from './core/uciParser';
import { SAMPLE_PGNS } from './data/samplePgns';
import { BridgeEngine } from './engine/BridgeEngine';
import type { EngineClient } from './engine/EngineClient';
import { WasmEngine } from './engine/WasmEngine';
import type {
  EngineMode,
  EngineSource,
  EngineTelemetry,
  HeatmapOptions,
  PgnGameRecord,
} from './types/chess';

const INITIAL_HEATMAP_OPTIONS: HeatmapOptions = {
  aggregation: 'spatial',
  view: 'net',
  weighting: 'count',
  includeXray: false,
  temporalDecay: 1.0,
  opacity: 0.72,
  showNumbers: true,
  colorblindPalette: false,
};

const INITIAL_TELEMETRY: EngineTelemetry = {
  ready: false,
  running: false,
  engineName: 'Stockfish 17.1 WASM',
  source: 'wasm',
  lines: [],
  bestMoveUci: null,
  error: null,
};

export function App() {
  const [games, setGames] = useState<PgnGameRecord[]>(() =>
    parsePgnCollection(SAMPLE_PGNS[0].pgn),
  );
  const [originalGames, setOriginalGames] = useState<PgnGameRecord[]>(games);
  const [activeGameIndex, setActiveGameIndex] = useState(0);
  const [currentPly, setCurrentPly] = useState(0);
  const [isBranched, setIsBranched] = useState(false);

  const [flipped, setFlipped] = useState(false);
  const [isAutoPlaying, setIsAutoPlaying] = useState(false);
  const [autoPlayMs, setAutoPlayMs] = useState(900);
  const [pgnModalOpen, setPgnModalOpen] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  const [heatmapOptions, setHeatmapOptions] = useState<HeatmapOptions>(INITIAL_HEATMAP_OPTIONS);
  const [inspectedSquare, setInspectedSquare] = useState<number | null>(null);
  const [pinnedSquare, setPinnedSquare] = useState<number | null>(null);

  // Engine state
  const [engineSource, setEngineSource] = useState<EngineSource>('wasm');
  const [engineMode, setEngineMode] = useState<EngineMode>('analysis');
  const [bridgeUrl, setBridgeUrl] = useState('ws://127.0.0.1:8765');
  const [bridgeBinaryPath, setBridgeBinaryPath] = useState('/opt/homebrew/bin/stockfish');
  const [searchDepth, setSearchDepth] = useState(14);
  const [skillLevel, setSkillLevel] = useState(12);
  const [telemetry, setTelemetry] = useState<EngineTelemetry>(INITIAL_TELEMETRY);
  const [connectCounter, setConnectCounter] = useState(0);

  const engineRef = useRef<EngineClient | null>(null);

  const activeGame = games[activeGameIndex] ?? games[0];
  const plyNode = activeGame.plies[currentPly] ?? activeGame.plies[0];

  // Keep latest game, ply, and handler in refs for async engine callbacks
  const positionRef = useRef({
    fen: plyNode.fen,
    ply: currentPly,
    mode: engineMode,
    activeGameIndex,
    activeGame,
  });
  positionRef.current = {
    fen: plyNode.fen,
    ply: currentPly,
    mode: engineMode,
    activeGameIndex,
    activeGame,
  };

  const { spatial, temporal } = useMemo(
    () =>
      computeGameHeatmaps(activeGame.plies, {
        weighting: heatmapOptions.weighting,
        includeXray: heatmapOptions.includeXray,
        temporalDecay: heatmapOptions.temporalDecay,
      }),
    [
      activeGame.plies,
      heatmapOptions.weighting,
      heatmapOptions.includeXray,
      heatmapOptions.temporalDecay,
    ],
  );

  const currentSpatialFrame = spatial[currentPly] ?? spatial[0];
  const currentTemporalFrame = temporal[currentPly] ?? temporal[0];

  const handleBoardMove = useCallback(
    (move: { from: string; to: string; promotion?: string }) => {
      const snap = positionRef.current;
      const result = applyMoveAtPly(snap.activeGame, snap.ply, move);
      if (!result) return;

      setIsAutoPlaying(false);
      setGames((prevGames) => {
        const copy = [...prevGames];
        copy[snap.activeGameIndex] = result.game;
        return copy;
      });
      setCurrentPly(result.nextPly);
      if (result.branched) setIsBranched(true);
    },
    [],
  );

  const handleBoardMoveRef = useRef(handleBoardMove);
  handleBoardMoveRef.current = handleBoardMove;

  // Engine connection lifecycle
  useEffect(() => {
    let cancelled = false;
    engineRef.current?.disconnect();
    engineRef.current = null;

    setTelemetry({
      ready: false,
      running: false,
      engineName:
        engineSource === 'wasm' ? 'Stockfish 17.1 WASM' : `Local UCI (${bridgeBinaryPath})`,
      source: engineSource,
      lines: [],
      bestMoveUci: null,
      error: null,
    });

    const callbacks = {
      onTelemetry: (next: EngineTelemetry) => {
        if (!cancelled) setTelemetry(next);
      },
      onBestMove: (uciMove: string, searchedFen: string) => {
        if (cancelled) return;
        const snap = positionRef.current;
        if (snap.fen !== searchedFen) return;

        const enginePlaysTurn =
          snap.mode === 'play-white' ? 'b' : snap.mode === 'play-black' ? 'w' : null;
        const turnInFen = searchedFen.split(/\s+/)[1] === 'b' ? 'b' : 'w';
        if (enginePlaysTurn && enginePlaysTurn === turnInFen && uciMove.length >= 4) {
          handleBoardMoveRef.current({
            from: uciMove.slice(0, 2),
            to: uciMove.slice(2, 4),
            promotion: uciMove.length > 4 ? uciMove[4] : undefined,
          });
        }
      },
    };

    const client: EngineClient =
      engineSource === 'wasm'
        ? new WasmEngine(callbacks)
        : new BridgeEngine({ wsUrl: bridgeUrl, binaryPath: bridgeBinaryPath }, callbacks);

    engineRef.current = client;

    client.connect().catch((err) => {
      if (cancelled) return;
      const msg = err instanceof Error ? err.message : String(err);
      setTelemetry((prev) => ({ ...prev, ready: false, running: false, error: msg }));
    });

    return () => {
      cancelled = true;
      client.disconnect();
    };
    // Reconnect explicitly on source or reconnect trigger
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engineSource, connectCounter]);

  // Trigger search when position, mode, or engine readiness changes
  useEffect(() => {
    const client = engineRef.current;
    if (!client || !telemetry.ready) return;

    if (engineMode === 'idle' || isAutoPlaying) {
      client.stop();
      return;
    }

    if (plyNode.isCheckmate || plyNode.isStalemate || plyNode.isDraw) {
      client.stop();
      return;
    }

    if (engineMode === 'analysis') {
      client.setOption('Skill Level', 20);
      client.startSearch({
        fen: plyNode.fen,
        depth: searchDepth,
        multipv: 2,
      });
      return;
    }

    const engineColor = engineMode === 'play-white' ? 'b' : 'w';
    if (plyNode.turn === engineColor) {
      client.setOption('Skill Level', skillLevel);
      client.startSearch({
        fen: plyNode.fen,
        depth: Math.min(searchDepth, 16),
        multipv: 1,
      });
    } else {
      client.stop();
    }
  }, [
    telemetry.ready,
    engineMode,
    plyNode.fen,
    plyNode.turn,
    plyNode.isCheckmate,
    plyNode.isStalemate,
    plyNode.isDraw,
    searchDepth,
    skillLevel,
    isAutoPlaying,
  ]);

  // Auto-play stepping timer
  useEffect(() => {
    if (!isAutoPlaying) return;
    if (currentPly >= activeGame.plies.length - 1) {
      setIsAutoPlaying(false);
      return;
    }
    const id = window.setTimeout(() => {
      setCurrentPly((p) => Math.min(activeGame.plies.length - 1, p + 1));
    }, autoPlayMs);
    return () => window.clearTimeout(id);
  }, [isAutoPlaying, currentPly, activeGame.plies.length, autoPlayMs]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setIsAutoPlaying(false);
        setCurrentPly((p) => Math.max(0, p - 1));
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setIsAutoPlaying(false);
        setCurrentPly((p) => Math.min(activeGame.plies.length - 1, p + 1));
      } else if (e.key === 'Home') {
        e.preventDefault();
        setIsAutoPlaying(false);
        setCurrentPly(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        setIsAutoPlaying(false);
        setCurrentPly(activeGame.plies.length - 1);
      } else if (e.key === ' ') {
        e.preventDefault();
        setIsAutoPlaying((prev) => !prev);
      } else if (e.key === 'f' || e.key === 'F') {
        setFlipped((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeGame.plies.length]);

  const handleLoadPgnText = (rawText: string): string | null => {
    try {
      const parsed = parsePgnCollection(rawText);
      if (parsed.length === 0) {
        return 'No valid chess games found in the provided PGN.';
      }
      setGames(parsed);
      setOriginalGames(parsed);
      setActiveGameIndex(0);
      setCurrentPly(0);
      setIsBranched(false);
      setIsAutoPlaying(false);
      engineRef.current?.newGame();
      return null;
    } catch (err) {
      return err instanceof Error ? err.message : 'Failed to parse PGN.';
    }
  };

  const handleNewBlankGame = () => {
    const blank = [createBlankGame()];
    setGames(blank);
    setOriginalGames(blank);
    setActiveGameIndex(0);
    setCurrentPly(0);
    setIsBranched(false);
    setIsAutoPlaying(false);
    engineRef.current?.newGame();
  };

  const handleResetBranch = () => {
    setGames(originalGames);
    setIsBranched(false);
    const maxOrig = (originalGames[activeGameIndex]?.plies.length ?? 1) - 1;
    setCurrentPly((p) => Math.min(p, maxOrig));
  };

  const handleDropFile = async (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingFile(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    const text = await file.text();
    const err = handleLoadPgnText(text);
    if (err) {
      setPgnModalOpen(true);
    }
  };

  const interactiveBoard =
    engineMode === 'analysis' ||
    engineMode === 'idle' ||
    (engineMode === 'play-white' && plyNode.turn === 'w') ||
    (engineMode === 'play-black' && plyNode.turn === 'b');

  const topLine = telemetry.lines[0];
  const whitePercent = scoreToWhitePercent(topLine?.score);

  const gameStatusLabel = plyNode.isCheckmate
    ? `Checkmate — ${plyNode.turn === 'w' ? 'Black' : 'White'} wins`
    : plyNode.isStalemate
      ? 'Draw by stalemate'
      : plyNode.isDraw
        ? 'Draw'
        : plyNode.inCheck
          ? `${plyNode.turn === 'w' ? 'White' : 'Black'} is in check`
          : `${plyNode.turn === 'w' ? 'White' : 'Black'} to move`;

  const bestArrow =
    engineMode === 'analysis' ? (topLine?.pvUci[0] ?? telemetry.bestMoveUci) : null;

  return (
    <div
      className={`app-shell ${isDraggingFile ? 'file-drag-over' : ''}`}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setIsDraggingFile(true);
        }
      }}
      onDragLeave={() => setIsDraggingFile(false)}
      onDrop={handleDropFile}
    >
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">CF</div>
          <div>
            <h1>ChessFlow</h1>
            <p>Per-Ply Threat &amp; Control Heatmaps · Engine Play · PGN Explorer</p>
          </div>
        </div>

        <div className="topbar-actions">
          <button type="button" className="btn-secondary" onClick={handleNewBlankGame}>
            <FilePlus2 size={15} /> New Game
          </button>
          <button type="button" className="btn-secondary" onClick={() => setPgnModalOpen(true)}>
            <FolderOpen size={15} /> Load / Export PGN
          </button>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => setFlipped((f) => !f)}
            title="Flip board (F)"
          >
            <ArrowUpDown size={15} /> Flip Board
          </button>
        </div>
      </header>

      <main className="workspace-grid">
        {/* Left column: Heatmap Controls & Square Inspector */}
        <aside className="side-column left-column">
          <HeatmapControls options={heatmapOptions} onChange={setHeatmapOptions} />
          <SquareInspector
            inspectedSquare={inspectedSquare}
            pinnedSquare={pinnedSquare}
            spatialFrame={currentSpatialFrame}
            temporalFrame={
              heatmapOptions.aggregation === 'temporal' ? currentTemporalFrame : undefined
            }
            onClearPin={() => setPinnedSquare(null)}
          />
        </aside>

        {/* Center column: Eval Bar + Chessboard + Per-Ply Summary Bar */}
        <section className="board-column">
          <div className="board-and-eval">
            <div
              className={`eval-bar ${flipped ? 'flipped' : ''}`}
              title="Engine evaluation (White perspective)"
            >
              <div
                className="eval-bar-fill-white"
                style={{
                  height: `${flipped ? 100 - whitePercent : whitePercent}%`,
                  backgroundColor: flipped ? '#1e293b' : '#f8fafc',
                }}
              />
              <span
                className={`eval-bar-label mono ${
                  whitePercent >= 50 ? 'eval-white-side' : 'eval-black-side'
                }`}
              >
                {topLine ? formatEngineScore(topLine.score) : '0.0'}
              </span>
            </div>

            <ChessBoard
              plyNode={plyNode}
              spatialFrame={currentSpatialFrame}
              temporalFrame={currentTemporalFrame}
              heatmapOptions={heatmapOptions}
              flipped={flipped}
              interactive={interactiveBoard}
              bestMoveUci={bestArrow}
              inspectedSquare={inspectedSquare}
              pinnedSquare={pinnedSquare}
              onHoverSquare={setInspectedSquare}
              onTogglePinSquare={(idx) =>
                setPinnedSquare((prev) => (prev === idx ? null : idx))
              }
              onMove={handleBoardMove}
            />
          </div>

          <div className="board-status-strip">
            <div className="status-pill">
              <span className={`turn-dot turn-${plyNode.turn}`} />
              <span>{gameStatusLabel}</span>
            </div>
            <div className="ply-metrics-summary mono">
              <span>W Ctrl: {currentSpatialFrame.totalWhiteControl}</span>
              <span>B Ctrl: {currentSpatialFrame.totalBlackControl}</span>
              <span>
                Net:{' '}
                {currentSpatialFrame.netBalance > 0
                  ? `+${currentSpatialFrame.netBalance}`
                  : currentSpatialFrame.netBalance}
              </span>
              <span>Tension: {currentSpatialFrame.totalTension}</span>
            </div>
          </div>
        </section>

        {/* Right column: PGN Move Timeline & Engine Panel */}
        <aside className="side-column right-column">
          <MoveListPanel
            games={games}
            activeGameIndex={activeGameIndex}
            activeGame={activeGame}
            currentPly={currentPly}
            isBranched={isBranched}
            isAutoPlaying={isAutoPlaying}
            autoPlayMs={autoPlayMs}
            spatialFrames={spatial}
            onSelectGame={(idx) => {
              setActiveGameIndex(idx);
              setCurrentPly(0);
              setIsBranched(false);
              setIsAutoPlaying(false);
            }}
            onJumpToPly={(ply) => {
              setIsAutoPlaying(false);
              setCurrentPly(ply);
            }}
            onToggleAutoPlay={() => setIsAutoPlaying((p) => !p)}
            onChangeAutoPlayMs={setAutoPlayMs}
            onResetBranch={handleResetBranch}
            onOpenPgnModal={() => setPgnModalOpen(true)}
          />

          <EnginePanel
            source={engineSource}
            mode={engineMode}
            telemetry={telemetry}
            bridgeUrl={bridgeUrl}
            bridgeBinaryPath={bridgeBinaryPath}
            searchDepth={searchDepth}
            skillLevel={skillLevel}
            onChangeSource={setEngineSource}
            onChangeMode={(nextMode) => {
              setEngineMode(nextMode);
              if (nextMode === 'play-black') setFlipped(true);
              if (nextMode === 'play-white') setFlipped(false);
            }}
            onChangeBridgeUrl={setBridgeUrl}
            onChangeBridgeBinaryPath={setBridgeBinaryPath}
            onReconnect={() => setConnectCounter((c) => c + 1)}
            onChangeSearchDepth={setSearchDepth}
            onChangeSkillLevel={setSkillLevel}
          />
        </aside>
      </main>

      <PgnLoaderModal
        open={pgnModalOpen}
        currentExportPgn={exportGameToPgn(activeGame)}
        currentThreatCsv={buildGameThreatCsv(activeGame.plies, spatial, temporal)}
        onClose={() => setPgnModalOpen(false)}
        onLoadPgnText={handleLoadPgnText}
      />

      {isDraggingFile && (
        <div className="file-drop-banner">Drop `.pgn` file anywhere to load</div>
      )}
    </div>
  );
}
export default App;
