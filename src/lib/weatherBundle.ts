import { get, set } from 'idb-keyval';
import type { ParsedEPW, EPWDataRow } from './epwParser';
import type { IemWindStationSelection } from './iem/windStationTypes';

export const WEATHER_BUNDLE_KEY = 'comfort-optimizer-weather-bundle';
export const WEATHER_STORAGE_KEY = 'comfort-optimizer-weather';

export type WindSourceKind = 'solar' | 'epw' | 'iem';

export interface WindSourceConfig {
  kind: WindSourceKind;
  /** When kind === 'epw' — separate weather file used only for wind fields. */
  epw?: ParsedEPW;
  epwLabel?: string;
  /** When kind === 'iem' */
  iemYearStart?: number;
  iemYearEnd?: number;
  iemStation?: IemWindStationSelection;
}

export interface WeatherBundle {
  solar: ParsedEPW;
  wind: WindSourceConfig;
}

export interface ResolvedWeather {
  rows: EPWDataRow[];
  metadata: ParsedEPW['metadata'];
  solar: ParsedEPW;
  wind: WindSourceConfig;
  windNote: string | null;
  windActive: boolean;
  windStationLine: string | null;
}

function reviveParsed(p: ParsedEPW): ParsedEPW {
  return {
    ...p,
    data: p.data.map(r => ({
      ...r,
      date: r.date instanceof Date ? r.date : new Date(r.date as string | number),
    })),
  };
}

function reviveBundle(b: WeatherBundle): WeatherBundle {
  return {
    solar: reviveParsed(b.solar),
    wind: b.wind.epw ? { ...b.wind, epw: reviveParsed(b.wind.epw) } : b.wind,
  };
}

/** Drop sessionStorage copies — full EPW JSON exceeds the ~5MB quota. */
function clearSessionWeatherKeys(): void {
  try {
    sessionStorage.removeItem(WEATHER_BUNDLE_KEY);
    sessionStorage.removeItem(WEATHER_STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

/** Migrate legacy sessionStorage payloads into IndexedDB once. */
async function readLegacySessionBundle(): Promise<WeatherBundle | null> {
  try {
    const rawBundle = sessionStorage.getItem(WEATHER_BUNDLE_KEY);
    if (rawBundle) {
      const b = reviveBundle(JSON.parse(rawBundle) as WeatherBundle);
      await writeWeatherBundle(b);
      return b;
    }
    const rawSolar = sessionStorage.getItem(WEATHER_STORAGE_KEY);
    if (!rawSolar) return null;
    const bundle: WeatherBundle = { solar: reviveParsed(JSON.parse(rawSolar) as ParsedEPW), wind: { kind: 'solar' } };
    await writeWeatherBundle(bundle);
    return bundle;
  } catch {
    return null;
  }
}

/**
 * Persist weather in IndexedDB (large EPW hourly arrays exceed sessionStorage quota).
 */
export async function writeWeatherBundle(bundle: WeatherBundle): Promise<void> {
  await set(WEATHER_BUNDLE_KEY, bundle);
  await set(WEATHER_STORAGE_KEY, bundle.solar);
  clearSessionWeatherKeys();
}

export async function readWeatherBundle(): Promise<WeatherBundle | null> {
  try {
    const stored = await get<WeatherBundle>(WEATHER_BUNDLE_KEY);
    if (stored) return reviveBundle(stored);

    const legacySolar = await get<ParsedEPW>(WEATHER_STORAGE_KEY);
    if (legacySolar) {
      return { solar: reviveParsed(legacySolar), wind: { kind: 'solar' } };
    }

    return await readLegacySessionBundle();
  } catch {
    return null;
  }
}

/** Solar file only — used by optimizer 3D + side charts. */
export async function readStoredSolarWeather(): Promise<ParsedEPW | null> {
  const bundle = await readWeatherBundle();
  return bundle?.solar ?? null;
}

export function windSourceSummary(wind: WindSourceConfig): string {
  if (wind.kind === 'solar') return 'Same file as solar';
  if (wind.kind === 'epw') return wind.epwLabel ?? wind.epw?.sourceFileLabel ?? 'Separate EPW file';
  if (wind.kind === 'iem' && wind.iemStation) {
    const yLo = wind.iemYearStart ?? wind.iemYearEnd ?? '';
    const yHi = wind.iemYearEnd ?? wind.iemYearStart ?? '';
    const yrs = yLo === yHi ? `${yLo}` : `${yLo}–${yHi}`;
    return `IEM ${wind.iemStation.stationId} (${yrs})`;
  }
  return 'IEM mesonet';
}
