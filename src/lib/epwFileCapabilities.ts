import type { ParsedEPW } from './epwParser';

export type WeatherDataCategory = 'solar' | 'wind' | 'temperature' | 'humidity' | 'sky';

export interface FileTypeCapabilities {
  label: string;
  categories: WeatherDataCategory[];
  description: string;
  /** Short chips for UI */
  includes: string[];
}

const EPW_FULL: FileTypeCapabilities = {
  label: 'EPW',
  categories: ['solar', 'wind', 'temperature', 'humidity', 'sky'],
  description: 'Full hourly weather: solar radiation, temperature, humidity, wind, and sky cover.',
  includes: ['Solar', 'Wind', 'Temp', 'Humidity'],
};

const FILE_TYPE_CAPS: Record<string, Omit<FileTypeCapabilities, 'label'>> = {
  TMY3: {
    categories: ['solar', 'wind', 'temperature', 'humidity', 'sky'],
    description:
      'Typical Meteorological Year v3 — representative year of hourly solar, temperature, humidity, and wind for energy modeling.',
    includes: ['Solar', 'Wind', 'Temp', 'Humidity'],
  },
  TMY2: {
    categories: ['solar', 'wind', 'temperature', 'humidity', 'sky'],
    description: 'Typical Meteorological Year v2 — same fields as TMY3, older selection method.',
    includes: ['Solar', 'Wind', 'Temp', 'Humidity'],
  },
  TMY: {
    categories: ['solar', 'wind', 'temperature', 'humidity', 'sky'],
    description: 'Typical Meteorological Year — full hourly EPW dataset.',
    includes: ['Solar', 'Wind', 'Temp', 'Humidity'],
  },
  TMYX: {
    categories: ['solar', 'wind', 'temperature', 'humidity', 'sky'],
    description: 'Multi-year TMYx window — statistically blended typical year with full EPW fields.',
    includes: ['Solar', 'Wind', 'Temp', 'Humidity'],
  },
  IWEC: {
    categories: ['solar', 'wind', 'temperature', 'humidity', 'sky'],
    description: 'International Weather for Energy Calculations — global typical year EPW.',
    includes: ['Solar', 'Wind', 'Temp', 'Humidity'],
  },
  TRY: {
    categories: ['solar', 'wind', 'temperature', 'humidity', 'sky'],
    description: 'Test Reference Year — full EPW hourly record.',
    includes: ['Solar', 'Wind', 'Temp', 'Humidity'],
  },
};

export const IEM_WIND_ONLY: FileTypeCapabilities = {
  label: 'IEM mesonet',
  categories: ['wind'],
  description:
    'Iowa Environmental Mesonet ASOS/RWIS archive — observed wind speed and direction only (no solar radiation). Temperature for comfort scoring comes from your solar TMY file when wind is merged.',
  includes: ['Wind only'],
};

export function capabilitiesForFileLabel(label: string): FileTypeCapabilities {
  const key = label.replace(/^TMYx\s.*/i, 'TMYX').replace(/^NRC\s.*/i, 'TMY').toUpperCase();
  const base = FILE_TYPE_CAPS[key];
  if (base) return { label, ...base };
  if (/TMY/i.test(label)) return { label, ...FILE_TYPE_CAPS.TMY! };
  if (/future|GW|NRC/i.test(label)) {
    return {
      label,
      categories: ['solar', 'wind', 'temperature', 'humidity', 'sky'],
      description: 'Future climate projection EPW — full hourly fields for the projected period.',
      includes: ['Solar', 'Wind', 'Temp', 'Humidity'],
    };
  }
  return { ...EPW_FULL, label };
}

/** Measure which EPW columns have real (non-missing) data in the parsed file. */
export function measuredCapabilities(parsed: ParsedEPW): WeatherDataCategory[] {
  const cats = new Set<WeatherDataCategory>();
  const sample = parsed.data.slice(0, Math.min(parsed.data.length, 8760));
  const hasSolar = sample.some(
    r =>
      (typeof r.globalHorizontalRadiation === 'number' && r.globalHorizontalRadiation < 9999) ||
      (typeof r.directNormalRadiation === 'number' && r.directNormalRadiation < 9999),
  );
  const hasWind = sample.some(
    r =>
      typeof r.windSpeed === 'number' &&
      r.windSpeed < 999 &&
      typeof r.windDirection === 'number' &&
      r.windDirection < 999,
  );
  const hasTemp = sample.some(
    r => typeof r.dryBulbTemperature === 'number' && r.dryBulbTemperature < 99,
  );
  const hasHumidity = sample.some(
    r => typeof r.relativeHumidity === 'number' && r.relativeHumidity < 999,
  );
  if (hasSolar) cats.add('solar');
  if (hasWind) cats.add('wind');
  if (hasTemp) cats.add('temperature');
  if (hasHumidity) cats.add('humidity');
  return [...cats];
}

export function capabilityChips(parsed: ParsedEPW): string[] {
  const labelCaps = capabilitiesForFileLabel(parsed.sourceFileLabel ?? 'EPW');
  const measured = measuredCapabilities(parsed);
  const chips: string[] = [];
  if (measured.includes('solar') || labelCaps.categories.includes('solar')) chips.push('Solar');
  if (measured.includes('wind') || labelCaps.categories.includes('wind')) chips.push('Wind');
  if (measured.includes('temperature')) chips.push('Temp');
  if (measured.includes('humidity')) chips.push('Humidity');
  if (chips.length === 0) return labelCaps.includes;
  return chips;
}
