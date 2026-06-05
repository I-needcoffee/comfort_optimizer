import type { ParsedEPW, EPWDataRow } from './epwParser';
import type { IemWindStationSelection } from './iem/windStationTypes';

export const WEATHER_BUNDLE_KEY = 'comfort-optimizer-weather-bundle';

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
    data: p.data.map(r => ({ ...r, date: new Date(r.date) })),
  };
}

export function writeWeatherBundle(bundle: WeatherBundle): void {
  sessionStorage.setItem(WEATHER_BUNDLE_KEY, JSON.stringify(bundle));
  // Legacy key — solar file only (optimizer 3D / charts)
  sessionStorage.setItem('comfort-optimizer-weather', JSON.stringify(bundle.solar));
}

export function readWeatherBundle(): WeatherBundle | null {
  try {
    const raw = sessionStorage.getItem(WEATHER_BUNDLE_KEY);
    if (raw) {
      const b = JSON.parse(raw) as WeatherBundle;
      return {
        solar: reviveParsed(b.solar),
        wind: b.wind.epw ? { ...b.wind, epw: reviveParsed(b.wind.epw) } : b.wind,
      };
    }
    const legacy = sessionStorage.getItem('comfort-optimizer-weather');
    if (!legacy) return null;
    const solar = reviveParsed(JSON.parse(legacy) as ParsedEPW);
    return { solar, wind: { kind: 'solar' } };
  } catch {
    return null;
  }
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
