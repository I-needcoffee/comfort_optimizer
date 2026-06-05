import type { EPWDataRow, EPWVariable } from './epwParser';
import {
  calcUTCI,
  estimateMeanRadiantTemp,
  UTCI_COMFORT_LOW_C,
  UTCI_HOT_C,
} from './comfortUtci';
import type { GlobalFilterState } from './globalFilter';
import { rowsMatchSeasonHours } from './globalFilter';
import * as d3 from 'd3';
import { symmetricDiffBound } from './symmetricDiffDomain';

function comfortDistance(utci: number) {
  if (utci >= UTCI_COMFORT_LOW_C && utci <= UTCI_HOT_C) return 0;
  if (utci < UTCI_COMFORT_LOW_C) return UTCI_COMFORT_LOW_C - utci;
  return utci - UTCI_HOT_C;
}

export const ANALYSIS_CHART_VARIABLES: EPWVariable[] = [
  {
    id: 'radiationShadeScore',
    name: 'Radiation shade benefit',
    unit: 'index',
    min: -2,
    max: 2,
    category: 'Solar',
    // Narrow range improves diverging contrast around 0.
    fixedMin: -1.2,
    fixedMax: 1.2,
  },
  {
    id: 'sunComfortScore',
    name: 'Solar comfort (shade helps − sun helps)',
    unit: 'index',
    min: -1,
    max: 1,
    category: 'Comfort',
    fixedMin: -1.2,
    fixedMax: 1.2,
  },
  {
    id: 'sunComfortMag',
    name: 'Solar impact magnitude',
    unit: 'index',
    min: 0,
    max: 1,
    category: 'Comfort',
    fixedMin: 0,
    fixedMax: 3,
  },
  {
    id: 'windHelpfulMag',
    name: 'Helpful wind magnitude',
    unit: 'index',
    min: 0,
    max: 1,
    category: 'Comfort',
    fixedMin: 0,
    fixedMax: 3,
  },
  {
    id: 'windHarmfulMag',
    name: 'Harmful wind magnitude',
    unit: 'index',
    min: 0,
    max: 1,
    category: 'Comfort',
    fixedMin: 0,
    fixedMax: 3,
  },
];

function windMagnitudes(row: EPWDataRow): { helpful: number; harmful: number } {
  const wd = row.windDirection as number;
  const ws = (row.windSpeed as number) ?? 0;
  if (wd == null || Number.isNaN(wd) || ws <= 0.2) return { helpful: 0, harmful: 0 };
  const ta = row.dryBulbTemperature as number;
  if (ta == null) return { helpful: 0, harmful: 0 };
  const rh = (row.relativeHumidity as number) ?? 50;
  const utciWind = calcUTCI(ta, ta, Math.max(0.5, ws), rh);
  const utciCalm = calcUTCI(ta, ta, 0.5, rh);
  const delta = comfortDistance(utciCalm) - comfortDistance(utciWind);
  const weight = ws;
  if (delta > 0) return { helpful: delta * weight, harmful: 0 };
  if (delta < 0) return { helpful: 0, harmful: -delta * weight };
  return { helpful: 0, harmful: 0 };
}

function solarScores(row: EPWDataRow): { score: number; helpful: number; harmful: number; mag: number } {
  const ta = row.dryBulbTemperature as number;
  if (ta == null) return { score: 0, helpful: 0, harmful: 0, mag: 0 };
  const rh = (row.relativeHumidity as number) ?? 50;
  const ws = Math.max(0.5, (row.windSpeed as number) ?? 0.5);
  const ghi = (row.globalHorizontalRadiation as number) ?? 0;
  if (ghi <= 0) return { score: 0, helpful: 0, harmful: 0, mag: 0 };
  const utciOpen = calcUTCI(ta, estimateMeanRadiantTemp(ta, ghi, ws, 1), ws, rh);
  const utciShaded = calcUTCI(ta, estimateMeanRadiantTemp(ta, ghi, ws, 0.15), ws, rh);
  const openDist = comfortDistance(utciOpen);
  const shadedDist = comfortDistance(utciShaded);
  const shadeRelief = openDist - shadedDist;
  let helpful = 0;
  let harmful = 0;
  if (shadeRelief > 0) helpful = shadeRelief * (ghi / 400);
  else harmful = -shadeRelief * (ghi / 400);
  const score = helpful - harmful;
  return { score, helpful, harmful, mag: Math.max(helpful, harmful) };
}

/** Attach per-hour comfort analysis fields used by SunPath, DataExplorer, and WindRose cards. */
export function enrichAnalysisChartRows(data: EPWDataRow[]): EPWDataRow[] {
  return data.map(row => {
    const solar = solarScores(row);
    const wind = windMagnitudes(row);
    return {
      ...row,
      radiationShadeScore: solar.score,
      sunComfortScore: solar.score,
      sunComfortMag: solar.mag,
      windHelpfulMag: wind.helpful,
      windHarmfulMag: wind.harmful,
    };
  });
}

export function filterWindRoseRows(data: EPWDataRow[], kind: 'helpful' | 'harmful'): EPWDataRow[] {
  const key = kind === 'helpful' ? 'windHelpfulMag' : 'windHarmfulMag';
  return data.filter(r => ((r[key] as number) ?? 0) > 0.001);
}

/** Symmetric diverging domain from occupied-hour scores (shared by SunPath + DataExplorer). */
export function computeAnalysisScoreDomain(
  data: EPWDataRow[],
  filter: GlobalFilterState,
  scoreKey: 'radiationShadeScore' | 'sunComfortScore' = 'radiationShadeScore',
): { min: number; max: number } {
  const scores = data
    .filter(r => rowsMatchSeasonHours(r, filter))
    .map(r => r[scoreKey] as number)
    .filter(v => typeof v === 'number' && !Number.isNaN(v) && Math.abs(v) > 1e-6);
  if (!scores.length) {
    return { min: -0.12, max: 0.12 };
  }
  const absSorted = scores.map(Math.abs).sort((a, b) => a - b);
  const p92 = d3.quantile(absSorted, 0.92) ?? symmetricDiffBound(scores);
  const bound = Math.max(p92 ?? 0, symmetricDiffBound(scores) * 0.85);
  // Slightly tighter domain → stronger blue/orange on heatmap + bars (still data-driven).
  const half = Math.max(bound * 0.82, 0.04);
  return { min: -half, max: half };
}

export function buildAnalysisVariables(
  weatherVars: EPWVariable[] | undefined,
  scoreDomain: { min: number; max: number },
): EPWVariable[] {
  const base = [...(weatherVars ?? [])];
  for (const v of ANALYSIS_CHART_VARIABLES) {
    if (!base.some(x => x.id === v.id)) base.push(v);
  }
  return base.map(v => {
    if (v.id === 'radiationShadeScore' || v.id === 'sunComfortScore') {
      return { ...v, fixedMin: scoreDomain.min, fixedMax: scoreDomain.max };
    }
    return v;
  });
}
