/** Chart card types — extracted from Climate Canvas for optimizer side panel. */
export type ChartType = 'explorer' | 'sunpath' | 'wind' | 'windrose' | 'utci' | 'empty';

export type UnitSystem = 'metric' | 'imperial';

export type CompareUtciSharedControls = {
  aggregation?: 'hour' | 'day' | 'week' | 'month';
  setAggregation?: (v: 'hour' | 'day' | 'week' | 'month') => void;
  includeSun?: boolean;
  setIncludeSun?: (v: boolean) => void;
  includeWind?: boolean;
  setIncludeWind?: (v: boolean) => void;
  colorMode?: 'category' | 'gradient';
  setColorMode?: (v: 'category' | 'gradient') => void;
  gradientId?: string;
  setGradientId?: (v: string) => void;
  showSettings?: boolean;
  setShowSettings?: (v: boolean) => void;
  showStats?: boolean;
  setShowStats?: (v: boolean) => void;
};

export type CompareWindRoseSharedControls = {
  colorVar?: string;
  setColorVar?: (v: string) => void;
  gradientId?: string;
  setGradientId?: (v: string) => void;
  numBins?: number;
  setNumBins?: (v: number) => void;
  showSettings?: boolean;
  setShowSettings?: (v: boolean) => void;
  iem?: import('./lib/iem/windIemPrefsShared').CompareWindIemSharedControls;
};

export type CompareExplorerSharedControls = {
  aggregation?: 'hour' | 'day' | 'week' | 'month';
  setAggregation?: (v: 'hour' | 'day' | 'week' | 'month') => void;
  colorVar?: string;
  setColorVar?: (v: string) => void;
  gradientId?: string;
  setGradientId?: (v: string) => void;
  /** When set (e.g. analysis screen), SunPath/DataExplorer share this diverging domain. */
  colorDomain?: { min: number; max: number };
  showStats?: boolean;
  setShowStats?: (v: boolean) => void;
  showSettings?: boolean;
  setShowSettings?: (v: boolean) => void;
  barYDomain?: { min: number; max: number } | null;
  onBarYExtent?: (e: { min: number; max: number; pane: 'primary' | 'secondary' } | 'clear') => void;
};

export type CompareSunpathSharedControls = {
  aggregation?: 'hour' | 'day' | 'week' | 'month';
  setAggregation?: (v: 'hour' | 'day' | 'week' | 'month') => void;
  colorVar?: string;
  setColorVar?: (v: string) => void;
  radiusVar?: string;
  setRadiusVar?: (v: string) => void;
  gradientId?: string;
  setGradientId?: (v: string) => void;
  radiusMin?: number;
  setRadiusMin?: (v: number) => void;
  radiusMax?: number;
  setRadiusMax?: (v: number) => void;
  showSettings?: boolean;
  setShowSettings?: (v: boolean) => void;
  showStats?: boolean;
  setShowStats?: (v: boolean) => void;
};
