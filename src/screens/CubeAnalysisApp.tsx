import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { ParsedEPW } from '../lib/epwParser';
import { readWeatherBundle, windSourceSummary } from '../lib/weatherBundle';
import { resolveAnalysisWeather } from '../lib/resolveAnalysisWeather';
import type { ResolvedWeather } from '../lib/weatherBundle';
import {
  runCubeAnalysis,
  type CellImpactResult,
  type CubeAnalysisResult,
} from '../lib/cubeAnalysisEngine';
import type { AnalysisMode } from '../lib/cubeAnalysisConstants';
import {
  CUBE_FT,
  EVAL_PLANE_IN,
  DEFAULT_OCCUPIED,
  DOME_ICOSPHERE_SUBDIVISIONS,
  FT_TO_M,
} from '../lib/cubeAnalysisConstants';
import { buildIcosphereTriangles } from '../lib/domeIcosphere';
import { DEFAULT_GLOBAL_FILTER, type GlobalFilterState } from '../lib/globalFilter';
import type { DomePatchSelection } from '../lib/domePatchGeometry';
import { DomeViewport } from '../components/cube/DomeViewport';
import { AnalysisDomeToolbar } from '../components/cube/AnalysisDomeToolbar';
import {
  AnalysisWindPanel,
  AnalysisChartsPanel,
  buildAnalysisChartBundle,
} from '../AnalysisSidePanel';
import { useAnalysisLayout } from '../hooks/useAnalysisLayout';

function formatLocation(meta: ParsedEPW['metadata']) {
  const city = meta.city || 'Location';
  const state = meta.state ? `, ${meta.state}` : '';
  const wmo = meta.wmo ?? '--';
  const lat = meta.lat != null ? meta.lat.toFixed(2) : '--';
  const lng = meta.lng != null ? meta.lng.toFixed(2) : '--';
  return {
    title: `${city}${state}`,
    sub: `WMO ${wmo} | Lat: ${lat} Lng: ${lng}`,
  };
}

export function CubeAnalysisApp() {
  const [bundle, setBundle] = useState<Awaited<ReturnType<typeof readWeatherBundle>>>(null);
  const [bundleLoading, setBundleLoading] = useState(true);
  const [resolved, setResolved] = useState<ResolvedWeather | null>(null);
  const [resolvingWind, setResolvingWind] = useState(true);
  const weather = useMemo(
    () => (bundle && resolved ? { ...bundle.solar, data: resolved.rows } : null),
    [bundle, resolved],
  );
  const [mode, setMode] = useState<AnalysisMode>('both');
  const [result, setResult] = useState<CubeAnalysisResult | null>(null);
  const [displayCells, setDisplayCells] = useState<CellImpactResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [progressDetail, setProgressDetail] = useState('');
  const [windScreenFt, setWindScreenFt] = useState(6);
  const [domeSubdivisions, setDomeSubdivisions] = useState(DOME_ICOSPHERE_SUBDIVISIONS);
  const [windPanelOpen, setWindPanelOpen] = useState(true);
  const [chartsPanelOpen, setChartsPanelOpen] = useState(true);
  const [showSunPath, setShowSunPath] = useState(false);
  const [selection, setSelection] = useState<DomePatchSelection | null>(null);

  const [chartFilter, setChartFilter] = useState<GlobalFilterState>(() => ({
    ...DEFAULT_GLOBAL_FILTER,
    startMonth: DEFAULT_OCCUPIED.startMonth,
    endMonth: DEFAULT_OCCUPIED.endMonth,
    startHour: DEFAULT_OCCUPIED.startHour,
    endHour: DEFAULT_OCCUPIED.endHour,
  }));

  const chartBundle = useMemo(
    () => (weather ? buildAnalysisChartBundle(weather, chartFilter) : null),
    [weather, chartFilter],
  );

  const domePatchCount = useMemo(
    () => buildIcosphereTriangles(domeSubdivisions).length,
    [domeSubdivisions],
  );

  const { gridRef } = useAnalysisLayout();

  useEffect(() => {
    const el = gridRef.current;
    if (!el) return;
    el.dataset.windPanel = windPanelOpen ? 'open' : 'closed';
    el.dataset.chartsPanel = chartsPanelOpen ? 'open' : 'closed';
    window.dispatchEvent(new Event('analysis-layout-changed'));
  }, [gridRef, windPanelOpen, chartsPanelOpen]);

  const recomputeDisplay = useCallback((r: CubeAnalysisResult, m: AnalysisMode) => {
    setDisplayCells(
      r.cells.map(c => ({
        ...c,
        impact: m === 'solar' ? c.solarImpact : m === 'wind' ? c.windImpact : c.impact,
      })),
    );
  }, []);

  useEffect(() => {
    let cancelled = false;
    setBundleLoading(true);
    readWeatherBundle().then(b => {
      if (cancelled) return;
      if (!b) {
        window.location.href = '/';
        return;
      }
      setBundle(b);
      setBundleLoading(false);
    });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!bundle) return;
    let cancelled = false;
    setResolvingWind(true);
    (async () => {
      const r = await resolveAnalysisWeather(bundle);
      if (cancelled) return;
      setResolved(r);
      setResolvingWind(false);
    })();
    return () => { cancelled = true; };
  }, [bundle]);

  useEffect(() => {
    if (!weather || resolvingWind) return;
    let cancelled = false;
    (async () => {
      setLoading(true);
      setProgress(0);
      const r = await runCubeAnalysis(
        weather.data,
        weather.metadata,
        'both',
        (pct, detail) => {
          if (!cancelled) {
            setProgress(pct);
            setProgressDetail(detail);
          }
        },
        {
          windShelter: { surroundWallHeightM: windScreenFt * FT_TO_M },
          icosphereSubdivisions: domeSubdivisions,
        },
      );
      if (cancelled) return;
      setResult(r);
      recomputeDisplay(r, 'both');
      setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [weather, resolvingWind, windScreenFt, domeSubdivisions, recomputeDisplay]);

  useEffect(() => {
    if (result) recomputeDisplay(result, mode);
  }, [mode, result, recomputeDisplay]);

  if (bundleLoading || !bundle || !weather) return null;

  const meta = weather.metadata;
  const loc = formatLocation(meta);
  const windSourceLine = resolved?.windStationLine ?? windSourceSummary(bundle.wind);

  return (
    <div id="analysis-screen" className="screen">
      <div
        className="optimizer-grid analysis-layout-grid"
        ref={gridRef}
        data-wind-panel={windPanelOpen ? 'open' : 'closed'}
        data-charts-panel={chartsPanelOpen ? 'open' : 'closed'}
      >
        <aside className="analysis-column analysis-column-wind" aria-label="Wind analysis">
          {windPanelOpen && result && chartBundle && (
            <AnalysisWindPanel weather={weather} chart={chartBundle} sunHours={result.sunHours} />
          )}
        </aside>

        <div id="canvas-container" className="analysis-column analysis-column-dome">
          <AnalysisDomeToolbar
            locationTitle={loc.title}
            locationSub={`${loc.sub} · Wind: ${windSourceLine}`}
            chartFilter={chartFilter}
            onChartFilterChange={setChartFilter}
            windScreenFt={windScreenFt}
            onWindScreenFtChange={setWindScreenFt}
            domeSubdivisions={domeSubdivisions}
            onDomeSubdivisionsChange={setDomeSubdivisions}
            domePatchCount={domePatchCount}
            baselineComfort={result && !loading ? result.baselineComfort : null}
            mode={mode}
            onModeChange={setMode}
            showSunPath={showSunPath}
            onShowSunPathChange={setShowSunPath}
            sunPathAvailable={meta.lat != null && meta.lng != null}
            selection={selection}
            loading={loading}
            onDesign={() => {
              sessionStorage.setItem(
                'comfort-optimizer-site',
                JSON.stringify({
                  widthFt: CUBE_FT,
                  depthFt: CUBE_FT,
                  evalPlaneIn: EVAL_PLANE_IN,
                  gridDensity: 5,
                }),
              );
              window.location.href = '/optimizer.html';
            }}
          />

          <div className="analysis-dome-stage">
            <button
              type="button"
              className="analysis-collapse-tab analysis-collapse-tab-left"
              title={windPanelOpen ? 'Hide wind charts' : 'Show wind charts'}
              aria-expanded={windPanelOpen}
              onClick={() => setWindPanelOpen(open => !open)}
            >
              {windPanelOpen ? <ChevronLeft size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}
            </button>
            <button
              type="button"
              className="analysis-collapse-tab analysis-collapse-tab-right"
              title={chartsPanelOpen ? 'Hide sun charts' : 'Show sun charts'}
              aria-expanded={chartsPanelOpen}
              onClick={() => setChartsPanelOpen(open => !open)}
            >
              {chartsPanelOpen ? <ChevronRight size={14} aria-hidden /> : <ChevronLeft size={14} aria-hidden />}
            </button>

            {displayCells.length > 0 ? (
              <DomeViewport
                cells={displayCells}
                metadata={meta}
                showSunPath={showSunPath}
                selection={selection}
                onSelectionChange={setSelection}
              />
            ) : (
              <div className="analysis-canvas-placeholder">Preparing dome…</div>
            )}
          </div>
        </div>

        <aside className="analysis-column analysis-column-charts" aria-label="Solar analysis">
          {chartsPanelOpen && result && chartBundle && (
            <AnalysisChartsPanel weather={weather} chart={chartBundle} sunHours={result.sunHours} />
          )}
        </aside>
      </div>

      {(bundleLoading || resolvingWind || loading) && (
        <div id="loader" className="loading-overlay">
          <div className="spinner" />
          <div id="loader-text" className="loading-text">
            {bundleLoading
              ? 'Loading weather data…'
              : resolvingWind
              ? 'Loading wind data for analysis…'
              : `Scoring ${domePatchCount} dome triangles… ${Math.round(progress * 100)}%`}
          </div>
          {!resolvingWind ? (
            <>
              <div className="loader-progress-wrap" aria-hidden="true">
                <div className="loader-progress-bar" style={{ width: `${progress * 100}%` }} />
              </div>
              <p className="loader-detail">{progressDetail}</p>
            </>
          ) : null}
          {resolved?.windNote ? <p className="loader-detail">{resolved.windNote}</p> : null}
        </div>
      )}
    </div>
  );
}
