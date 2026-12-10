import type {
  HeatmapOptions,
  SpatialHeatmapFrame,
  TemporalHeatmapFrame,
} from '../types/chess';

export interface CellOverlayStyle {
  backgroundColor: string;
  badgeText: string | null;
  badgeTone: 'white' | 'black' | 'tension' | 'neutral';
}

function formatScore(val: number, isTemporal: boolean): string {
  if (!isTemporal && Number.isInteger(val)) return String(val);
  if (Math.abs(val) >= 100) return String(Math.round(val));
  if (Math.abs(val - Math.round(val)) < 0.05) return String(Math.round(val));
  return val.toFixed(1);
}

export function getCellOverlay(
  squareIndex: number,
  spatialFrame: SpatialHeatmapFrame,
  temporalFrame: TemporalHeatmapFrame | undefined,
  options: HeatmapOptions,
): CellOverlayStyle {
  const isTemporal = options.aggregation === 'temporal' && !!temporalFrame;
  const sp = spatialFrame.squares[squareIndex];
  const tp = temporalFrame?.squares[squareIndex];

  const whiteVal = isTemporal ? tp!.whiteScore : sp.whiteScore;
  const blackVal = isTemporal ? tp!.blackScore : sp.blackScore;
  const netVal = isTemporal ? tp!.net : sp.net;
  const tensionVal = isTemporal ? tp!.tension : sp.tension;

  const alphaScale = options.opacity;
  if (alphaScale <= 0.01) {
    return {
      backgroundColor: 'transparent',
      badgeText: options.showNumbers ? computeBadgeText(whiteVal, blackVal, netVal, tensionVal, options, isTemporal) : null,
      badgeTone: getBadgeTone(netVal, tensionVal, options.view),
    };
  }

  const whiteRgb = options.colorblindPalette ? '14, 165, 233' : '56, 189, 248'; // sky/cyan
  const blackRgb = options.colorblindPalette ? '249, 115, 22' : '244, 63, 94'; // orange / rose-red
  const tensionRgb = '245, 158, 11'; // amber-gold

  let backgroundColor = 'transparent';

  if (options.view === 'net') {
    const normMax = isTemporal
      ? Math.max(1, temporalFrame!.maxAbsNet)
      : options.weighting === 'value'
        ? 12
        : 4;
    const strength = Math.min(1, Math.abs(netVal) / normMax);
    if (strength > 0.01) {
      const a = (0.14 + 0.68 * Math.pow(strength, 0.8)) * alphaScale;
      const rgb = netVal > 0 ? whiteRgb : blackRgb;
      backgroundColor = `rgba(${rgb}, ${a.toFixed(3)})`;
    }
  } else if (options.view === 'white') {
    const normMax = isTemporal
      ? Math.max(1, temporalFrame!.maxSideScore)
      : options.weighting === 'value'
        ? 14
        : 4.5;
    const strength = Math.min(1, whiteVal / normMax);
    if (strength > 0.01) {
      const a = (0.14 + 0.7 * Math.pow(strength, 0.8)) * alphaScale;
      backgroundColor = `rgba(${whiteRgb}, ${a.toFixed(3)})`;
    }
  } else if (options.view === 'black') {
    const normMax = isTemporal
      ? Math.max(1, temporalFrame!.maxSideScore)
      : options.weighting === 'value'
        ? 14
        : 4.5;
    const strength = Math.min(1, blackVal / normMax);
    if (strength > 0.01) {
      const a = (0.14 + 0.7 * Math.pow(strength, 0.8)) * alphaScale;
      backgroundColor = `rgba(${blackRgb}, ${a.toFixed(3)})`;
    }
  } else if (options.view === 'tension') {
    const normMax = isTemporal
      ? Math.max(1, temporalFrame!.maxTension)
      : options.weighting === 'value'
        ? 10
        : 3.5;
    const strength = Math.min(1, tensionVal / normMax);
    if (strength > 0.01) {
      const a = (0.16 + 0.72 * Math.pow(strength, 0.78)) * alphaScale;
      backgroundColor = `rgba(${tensionRgb}, ${a.toFixed(3)})`;
    }
  }

  return {
    backgroundColor,
    badgeText: options.showNumbers
      ? computeBadgeText(whiteVal, blackVal, netVal, tensionVal, options, isTemporal)
      : null,
    badgeTone: getBadgeTone(netVal, tensionVal, options.view),
  };
}

function getBadgeTone(
  netVal: number,
  tensionVal: number,
  view: HeatmapOptions['view'],
): CellOverlayStyle['badgeTone'] {
  if (view === 'tension') return tensionVal > 0 ? 'tension' : 'neutral';
  if (view === 'white') return 'white';
  if (view === 'black') return 'black';
  if (netVal > 0.05) return 'white';
  if (netVal < -0.05) return 'black';
  return 'neutral';
}

function computeBadgeText(
  whiteVal: number,
  blackVal: number,
  netVal: number,
  tensionVal: number,
  options: HeatmapOptions,
  isTemporal: boolean,
): string | null {
  if (options.view === 'net') {
    if (Math.abs(netVal) < 0.05 && whiteVal < 0.05 && blackVal < 0.05) return null;
    if (Math.abs(netVal) < 0.05) return '0';
    const prefix = netVal > 0 ? '+' : '-';
    return `${prefix}${formatScore(Math.abs(netVal), isTemporal)}`;
  }
  if (options.view === 'white') {
    return whiteVal > 0.05 ? formatScore(whiteVal, isTemporal) : null;
  }
  if (options.view === 'black') {
    return blackVal > 0.05 ? formatScore(blackVal, isTemporal) : null;
  }
  // tension
  if (tensionVal < 0.05) return null;
  return `${formatScore(whiteVal, isTemporal)}/${formatScore(blackVal, isTemporal)}`;
}
