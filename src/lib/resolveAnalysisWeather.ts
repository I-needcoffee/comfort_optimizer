import type { EPWDataRow } from './epwParser';
import { fetchParsedIemWindYears } from './iem/fetchIemWindYear';
import {
  mergeHourlyWindFromMultiYearIemIntoEpw,
  stationClockKey,
} from './iem/mergeEpwWind';
import {
  messageForResolvedIemWindStation,
  resolveIemWindStationForEpw,
  stationLineForSelection,
} from './iem/resolveIemWindStation';
import type { ResolvedWeather, WeatherBundle } from './weatherBundle';

function mergeWindFromEpwOntoSolar(solarRows: EPWDataRow[], windRows: EPWDataRow[]): EPWDataRow[] {
  const lookup = new Map<number, { speed: number; dir: number }>();
  for (const r of windRows) {
    const ws = r.windSpeed as number;
    const wd = r.windDirection as number;
    if (ws == null || ws >= 999 || wd == null || wd >= 999) continue;
    lookup.set(stationClockKey(r.month, r.day, r.hour), { speed: ws, dir: wd });
  }
  return solarRows.map(r => {
    const w = lookup.get(stationClockKey(r.month, r.day, r.hour));
    if (!w) return r;
    return { ...r, windSpeed: w.speed, windDirection: w.dir };
  });
}

function inclusiveYears(start: number, end: number): number[] {
  const lo = Math.min(start, end);
  const hi = Math.max(start, end);
  const out: number[] = [];
  for (let y = lo; y <= hi; y++) out.push(y);
  return out;
}

/**
 * Build analysis-ready hourly rows: solar fields from the solar file, wind from the configured source.
 */
export async function resolveAnalysisWeather(bundle: WeatherBundle): Promise<ResolvedWeather> {
  const { solar, wind } = bundle;
  const base: ResolvedWeather = {
    rows: solar.data,
    metadata: solar.metadata,
    solar,
    wind,
    windNote: null,
    windActive: false,
    windStationLine: null,
  };

  if (wind.kind === 'solar') {
    return base;
  }

  if (wind.kind === 'epw' && wind.epw) {
    const merged = mergeWindFromEpwOntoSolar(solar.data, wind.epw.data);
    return {
      ...base,
      rows: merged,
      windNote: `Wind from ${wind.epwLabel ?? wind.epw.sourceFileLabel ?? 'separate EPW file'}. Solar and temperature from ${solar.sourceFileLabel ?? 'solar file'}.`,
      windActive: true,
      windStationLine: wind.epwLabel ?? wind.epw.sourceFileLabel ?? null,
    };
  }

  if (wind.kind === 'iem') {
    const years = inclusiveYears(wind.iemYearStart ?? 0, wind.iemYearEnd ?? 0).filter(y => y >= 1980);
    if (years.length === 0) {
      return {
        ...base,
        windNote: 'No valid IEM year range — using wind from the solar weather file.',
      };
    }

    const res = await resolveIemWindStationForEpw(solar.metadata, wind.iemStation ?? null);
    if (res.kind !== 'eligible') {
      return {
        ...base,
        windNote: messageForResolvedIemWindStation(res),
      };
    }

    try {
      const windByYear = await fetchParsedIemWindYears(res.selection, years);
      const merged = mergeHourlyWindFromMultiYearIemIntoEpw(solar.data, solar.metadata, years, windByYear);
      const yLo = years[0]!;
      const yHi = years[years.length - 1]!;
      const rangeLabel = yLo === yHi ? `${yLo}` : `${yLo}–${yHi}`;
      const compositeNote =
        years.length > 1 ? ` · ${years.length}-year vector mean` : ` · UTC-aligned to EPW clock`;

      return {
        ...base,
        rows: merged,
        windNote: null,
        windActive: true,
        windStationLine: stationLineForSelection(res.selection, rangeLabel, compositeNote),
      };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return {
        ...base,
        windNote: `Could not load IEM wind (${msg}). Using wind from the solar weather file.`,
      };
    }
  }

  return base;
}
