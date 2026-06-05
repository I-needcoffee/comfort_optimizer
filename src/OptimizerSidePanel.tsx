import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
// @ts-ignore
import tc from 'jsthermalcomfort';
import { OptimizerNavSettings } from './OptimizerNavSettings';
import { ChartCardShell } from './components/ChartCardShell';
import { SunPath } from './components/SunPath';
import { UtciExplorer } from './components/UtciExplorer';
import { DEFAULT_GLOBAL_FILTER, type GlobalFilterState } from './lib/globalFilter';
import { GRADIENTS } from './lib/constants';
import type { ParsedEPW, EPWDataRow, EPWVariable } from './lib/epwParser';
import { getTransmissionForRow, subscribeShadingUpdates } from './lib/shadingStore';
import { estimateMeanRadiantTemp } from './lib/comfortUtci';
import type { UnitSystem } from './chartTypes';

function computeShadedUtci(row: EPWDataRow, getSolarTransmission: (row: EPWDataRow) => number): number {
  const tdb = (row.dryBulbTemperature as number) || 0;
  const rh = (row.relativeHumidity as number) || 50;
  const windSpeed = (row.windSpeed as number) || 0;
  const ghr = (row.globalHorizontalRadiation as number) || 0;
  const tr = estimateMeanRadiantTemp(tdb, ghr, windSpeed, getSolarTransmission(row));
  const v = Math.max(0.5, windSpeed);
  try {
    const result = tc.models.utci(tdb, tr, v, rh, 'SI', true, false);
    return Number.isFinite(result.utci) ? result.utci : tdb;
  } catch {
    return tdb;
  }
}

const UTCI_SHADED_VARIABLE: EPWVariable = {
  id: 'utciShaded',
  name: 'UTCI (with pergola shading)',
  unit: '\u00B0C',
  min: 0,
  max: 35,
  category: 'Comfort',
  fixedMin: -10,
  fixedMax: 45,
};

const WEATHER_STORAGE_KEY = 'comfort-optimizer-weather';

function reviveWeather(raw: ParsedEPW): ParsedEPW {
  const data = raw.data.map(row => {
    const month = row.month as number;
    const day = row.day as number;
    const hour = row.hour as number;
    const date =
      row.date instanceof Date && !Number.isNaN(row.date.getTime())
        ? row.date
        : new Date(2026, month - 1, day, hour, 0, 0);
    return { ...row, date };
  });
  return { ...raw, data };
}

function readStoredWeather(): ParsedEPW | null {
  try {
    const raw = sessionStorage.getItem(WEATHER_STORAGE_KEY);
    if (!raw) return null;
    return reviveWeather(JSON.parse(raw) as ParsedEPW);
  } catch {
    return null;
  }
}

function occupiedDetailToFilter(detail: {
  startMonth: number;
  endMonth: number;
  startHour: number;
  endHour: number;
}): GlobalFilterState {
  return {
    ...DEFAULT_GLOBAL_FILTER,
    startMonth: detail.startMonth,
    endMonth: detail.endMonth,
    startHour: detail.startHour,
    endHour: detail.endHour,
  };
}

export function OptimizerSidePanel() {
  const [weather, setWeather] = useState<ParsedEPW | null>(() => readStoredWeather());
  const [shadingRevision, setShadingRevision] = useState(0);
  const [chartFilter, setChartFilter] = useState<GlobalFilterState>(() => ({
    ...DEFAULT_GLOBAL_FILTER,
    startMonth: 1,
    endMonth: 12,
    startHour: 7,
    endHour: 18,
  }));
  const [sunpathShowShade, setSunpathShowShade] = useState(false);
  const [utciShowShade, setUtciShowShade] = useState(false);
  const unitSystem: UnitSystem = 'metric';
  const chartsStackRef = useRef<HTMLDivElement>(null);
  const [chartHeights, setChartHeights] = useState({ sun: 240, utci: 280 });

  const measureChartHeights = useCallback(() => {
    const stack = chartsStackRef.current;
    const panel = document.getElementById('charts-panel') as HTMLElement | null;
    if (!stack || !panel) return;

    const vh = window.innerHeight;
    const panelWidth = Math.round(Math.min(520, Math.max(272, (vh - 48) * 0.5)));
    panel.style.width = `${panelWidth}px`;
    document.documentElement.style.setProperty('--charts-panel-width', `${panelWidth}px`);

    const available = Math.max(220, panel.clientHeight - 12);
    const gap = 8;
    const plotTotal = available - gap;
    setChartHeights({
      sun: Math.max(120, Math.round(plotTotal * 0.4)),
      utci: Math.max(160, Math.round(plotTotal * 0.6)),
    });
  }, []);

  useLayoutEffect(() => {
    measureChartHeights();
    const stack = chartsStackRef.current;
    const panel = document.getElementById('charts-panel');
    if (!stack) return;
    const ro = new ResizeObserver(() => measureChartHeights());
    ro.observe(stack);
    if (panel) ro.observe(panel);
    window.addEventListener('resize', measureChartHeights);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measureChartHeights);
    };
  }, [measureChartHeights, weather]);

  useEffect(() => {
    return subscribeShadingUpdates(() => setShadingRevision(r => r + 1));
  }, []);

  useEffect(() => {
    const onOccupied = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail) setChartFilter(occupiedDetailToFilter(detail));
    };
    window.addEventListener('comfort-occupied-time-update', onOccupied);
    return () => window.removeEventListener('comfort-occupied-time-update', onOccupied);
  }, []);

  useEffect(() => {
    const onWeather = () => setWeather(readStoredWeather());
    window.addEventListener('comfort-weather-loaded', onWeather);
    return () => window.removeEventListener('comfort-weather-loaded', onWeather);
  }, []);

  const getSolarTransmission = useCallback((row: EPWDataRow) => getTransmissionForRow(row), [shadingRevision]);

  const displayData = useMemo(
    () =>
      weather?.data.map(row => ({
        ...row,
        utciShaded: computeShadedUtci(row, getSolarTransmission),
      })) ?? [],
    [weather, getSolarTransmission, shadingRevision],
  );

  const chartVariables = useMemo((): EPWVariable[] => {
    const base = [...(weather?.variables ?? [])];
    if (!base.some(v => v.id === 'utciShaded')) base.push(UTCI_SHADED_VARIABLE);
    return base;
  }, [weather?.variables]);

  const variables = chartVariables;

  if (!weather) {
    return (
      <div className="rounded-xl border border-gray-200 bg-white/90 p-4 text-sm text-gray-500">
        Weather data loading…
      </div>
    );
  }

  return (
    <>
      <OptimizerNavSettings />
      <div
        ref={chartsStackRef}
        className="comfort-charts-stack comfort-charts-compact flex min-h-0 flex-1 flex-col gap-2"
      >
      <ChartCardShell bodyHeight={chartHeights.sun}>
        <SunPath
          optimizerCompact
          onShowShadeHoursChange={setSunpathShowShade}
          metadata={weather.metadata}
          data={displayData}
          variables={variables}
          gradients={GRADIENTS}
          filter={chartFilter}
          unitSystem={unitSystem}
          heatmapTextColor="#374151"
          theme="light"
          setShowGradientModal={() => {}}
          getSolarTransmission={getSolarTransmission}
          shadingRevision={shadingRevision}
          showShadeHours={sunpathShowShade}
          sunpathShared={{
            colorVar: 'utciShaded',
            radiusVar: 'globalHorizontalRadiation',
            aggregation: 'hour',
          }}
        />
      </ChartCardShell>
      <ChartCardShell bodyHeight={chartHeights.utci}>
        <UtciExplorer
          optimizerCompact
          defaultColorMode="gradient"
          onShowShadeHoursChange={setUtciShowShade}
          data={displayData}
          gradients={GRADIENTS}
          filter={chartFilter}
          unitSystem={unitSystem}
          heatmapTextColor="#374151"
          theme="light"
          setShowGradientModal={() => {}}
          getSolarTransmission={getSolarTransmission}
          shadingRevision={shadingRevision}
          showShadeHours={utciShowShade}
        />
      </ChartCardShell>
      </div>
    </>
  );
}
