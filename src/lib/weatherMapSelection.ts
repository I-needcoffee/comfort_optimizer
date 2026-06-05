import type { ParsedEPW } from './epwParser';

/** Alternate weather file at the same site (lazy-loaded for wind source). */
export interface WeatherFileAlternate {
  label: string;
  load: () => Promise<ParsedEPW>;
}

export interface WeatherMapSelection {
  solar: ParsedEPW;
  siteName: string;
  alternates: WeatherFileAlternate[];
}
