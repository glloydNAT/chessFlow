export type PieceColor = 'w' | 'b';
export type PieceType = 'p' | 'n' | 'b' | 'r' | 'q' | 'k';
export type SquareIndex = number; // 0 (a8) .. 63 (h1) — row * 8 + col, rank 8 down to 1

export type HeatmapAggregation = 'spatial' | 'temporal';
export type HeatmapView = 'net' | 'white' | 'black' | 'tension';
export type WeightingMode = 'count' | 'value';

export interface HeatmapOptions {
  aggregation: HeatmapAggregation;
  view: HeatmapView;
  weighting: WeightingMode;
  includeXray: boolean;
  temporalDecay: number; // 1.0 = pure sum over plies 0..t, < 1.0 = exponential decay
  opacity: number; // 0..1
  showNumbers: boolean;
  colorblindPalette: boolean;
}

export interface SquareContributor {
  from: string; // algebraic e.g. 'e2'
  fromIndex: SquareIndex;
  color: PieceColor;
  piece: PieceType;
  weight: number;
  role: 'control' | 'attack' | 'defend';
  isXray: boolean;
}

export interface SquareMetrics {
  square: string;
  index: SquareIndex;
  whiteScore: number;
  blackScore: number;
  net: number; // whiteScore - blackScore
  tension: number; // min(whiteScore, blackScore)
  whiteCount: number;
  blackCount: number;
  contributors: SquareContributor[];
}

export interface SpatialHeatmapFrame {
  ply: number;
  fen: string;
  squares: SquareMetrics[]; // length 64
  totalWhiteControl: number;
  totalBlackControl: number;
  totalTension: number;
  netBalance: number;
}

export interface TemporalSquareAccumulator {
  square: string;
  index: SquareIndex;
  whiteScore: number;
  blackScore: number;
  net: number;
  tension: number;
}

export interface TemporalHeatmapFrame {
  ply: number;
  squares: TemporalSquareAccumulator[]; // length 64
  maxAbsNet: number;
  maxSideScore: number;
  maxTension: number;
}

export interface PlyNode {
  ply: number; // 0 = starting position (before move 1), 1 = after 1. ..., etc.
  fen: string;
  san: string | null;
  uci: string | null; // e.g. 'e2e4', 'e7e8q'
  from: string | null;
  to: string | null;
  turn: PieceColor; // side to move at this ply
  moveNumber: number;
  isWhiteMove: boolean; // whether the move leading to this ply was White's
  inCheck: boolean;
  isCheckmate: boolean;
  isStalemate: boolean;
  isDraw: boolean;
  comment?: string;
}

export interface PgnGameRecord {
  id: string;
  title: string;
  headers: Record<string, string>;
  rawPgn: string;
  initialFen: string;
  plies: PlyNode[];
}

export type EngineSource = 'wasm' | 'bridge';
export type EngineMode = 'analysis' | 'play-white' | 'play-black' | 'idle';

export interface EngineScore {
  type: 'cp' | 'mate';
  value: number; // always normalized to White's perspective by convention in UI
}

export interface EnginePvLine {
  multipv: number;
  depth: number;
  seldepth?: number;
  score: EngineScore;
  nodes?: number;
  nps?: number;
  pvUci: string[];
  pvSan?: string[];
}

export interface EngineTelemetry {
  ready: boolean;
  running: boolean;
  engineName: string;
  source: EngineSource;
  lines: EnginePvLine[];
  bestMoveUci: string | null;
  error: string | null;
}
