import { useLayoutEffect, useRef } from 'react';
import { ChartCardShell } from './components/ChartCardShell';
import { SunPath } from './components/SunPath';
import { DataExplorer } from './components/DataExplorer';
import { WindRose } from './components/WindRose';
import type { GlobalFilterState } from './lib/globalFilter';
import { GRADIENTS } from './lib/constants';
import type { ParsedEPW, EPWDataRow, EPWVariable } from './lib/epwParser';
import {
  enrichAnalysisChartRows,
  filterWindRoseRows,
  computeAnalysisScoreDomain,
  buildAnalysisVariables,
} from './lib/analysisChartData';
import { DIFFERENCE_DIVERGING_ID } from './lib/differenceDivergingColor';
import type { SunHourScore } from './lib/cubeAnalysisEngine';
import type { UnitSystem } from './chartTypes';
import { useAnalysisPanelSplitHeights } from './hooks/useAnalysisPanelSplitHeights';

export type AnalysisChartBundle = {
  chartFilter: GlobalFilterState;
  unitSystem: UnitSystem;
  displayData: EPWDataRow[];
  helpfulWindData: EPWDataRow[];
  harmfulWindData: EPWDataRow[];
  variables: EPWVariable[];
  gradients: typeof GRADIENTS;
  scoreDomain: { min: number; max: number };
};

export function buildAnalysisChartBundle(
  weather: ParsedEPW,
  chartFilter: GlobalFilterState,
): AnalysisChartBundle {
  const displayData = enrichAnalysisChartRows(weather.data);
  const scoreDomain = computeAnalysisScoreDomain(displayData, chartFilter);
  const variables = buildAnalysisVariables(weather.variables, scoreDomain);

  return {
    chartFilter,
    unitSystem: 'metric',
    displayData,
    helpfulWindData: filterWindRoseRows(displayData, 'helpful'),
    harmfulWindData: filterWindRoseRows(displayData, 'harmful'),
    variables,
    gradients: GRADIENTS,
    scoreDomain,
  };
}

interface AnalysisPanelsProps {
  weather: ParsedEPW;
  chart: AnalysisChartBundle;
  sunHours?: SunHourScore[];
}

const WIND_STACK_RATIOS = [1, 1] as const;
/** Slightly more height for radiation + 12×24 than sun path. */
const CHART_STACK_RATIOS = [2, 3] as const;

export function AnalysisWindPanel({ weather, chart }: AnalysisPanelsProps) {
  const {
    chartFilter,
    unitSystem,
    displayData,
    helpfulWindData,
    harmfulWindData,
    variables,
    gradients,
  } = chart;

  const panelRef = useRef<HTMLDivElement>(null);
  const [helpfulH, harmfulH] = useAnalysisPanelSplitHeights(panelRef, WIND_STACK_RATIOS);

  useLayoutEffect(() => {
    const remeasure = () => window.dispatchEvent(new Event('analysis-layout-changed'));
    const panel = panelRef.current;
    if (!panel) return;
    const ro = new ResizeObserver(remeasure);
    ro.observe(panel);
    return () => ro.disconnect();
  }, []);

  const roseProps = {
    metadata: weather.metadata,
    variables,
    gradients,
    filter: chartFilter,
    unitSystem,
    heatmapTextColor: '#374151',
    theme: 'light' as const,
    setShowGradientModal: () => {},
    optimizerCompact: true,
  };

  return (
    <div
      ref={panelRef}
      id="analysis-wind-panel"
      className="analysis-wind-panel hide-scrollbar"
    >
      <div className="comfort-charts-root analysis-panel-charts-root">
        <div className="comfort-charts-stack comfort-charts-compact analysis-fill-charts flex min-h-0 flex-1 flex-col gap-2">
          <ChartCardShell bodyHeight={helpfulH}>
            <WindRose
              {...roseProps}
              cardTitle="Helpful wind"
              data={helpfulWindData.length ? helpfulWindData : displayData}
              windRoseShared={{
                colorVar: 'windHelpfulMag',
                gradientId: 'comfort-helpful-blue',
              }}
            />
          </ChartCardShell>
          <ChartCardShell bodyHeight={harmfulH}>
            <WindRose
              {...roseProps}
              cardTitle="Harmful wind"
              data={harmfulWindData.length ? harmfulWindData : displayData}
              windRoseShared={{
                colorVar: 'windHarmfulMag',
                gradientId: 'comfort-harmful-orange',
              }}
            />
          </ChartCardShell>
        </div>
      </div>
    </div>
  );
}

export function AnalysisChartsPanel({ weather, chart }: AnalysisPanelsProps) {
  const { chartFilter, unitSystem, displayData, variables, gradients } = chart;

  const panelRef = useRef<HTMLDivElement>(null);
  const [sunH, explorerH] = useAnalysisPanelSplitHeights(panelRef, CHART_STACK_RATIOS);

  useLayoutEffect(() => {
    const remeasure = () => window.dispatchEvent(new Event('analysis-layout-changed'));
    const panel = panelRef.current;
    if (!panel) return;
    const ro = new ResizeObserver(remeasure);
    ro.observe(panel);
    return () => ro.disconnect();
  }, []);

  return (
    <div
      ref={panelRef}
      id="charts-panel"
      className="stats-panel stats-panel-charts analysis-charts-panel hide-scrollbar"
    >
      <div className="comfort-charts-root analysis-panel-charts-root">
        <div className="comfort-charts-stack comfort-charts-compact analysis-fill-charts flex min-h-0 flex-1 flex-col gap-2">
          <ChartCardShell bodyHeight={sunH}>
            <SunPath
              optimizerCompact
              metadata={weather.metadata}
              data={displayData}
              variables={variables}
              gradients={gradients}
              filter={chartFilter}
              unitSystem={unitSystem}
              heatmapTextColor="#374151"
              theme="light"
              setShowGradientModal={() => {}}
              sunpathShared={{
                colorVar: 'radiationShadeScore',
                radiusVar: 'globalHorizontalRadiation',
                aggregation: 'hour',
                gradientId: DIFFERENCE_DIVERGING_ID,
              }}
            />
          </ChartCardShell>
          <ChartCardShell bodyHeight={explorerH}>
            <DataExplorer
              optimizerCompact
              metadata={weather.metadata}
              defaultVariableId="radiationShadeScore"
              data={displayData}
              variables={variables}
              gradients={gradients}
              filter={chartFilter}
              unitSystem={unitSystem}
              heatmapTextColor="#374151"
              theme="light"
              setShowGradientModal={() => {}}
              explorerShared={{
                colorVar: 'radiationShadeScore',
                gradientId: DIFFERENCE_DIVERGING_ID,
                aggregation: 'month',
                colorDomain: chart.scoreDomain,
              }}
            />
          </ChartCardShell>
        </div>
      </div>
    </div>
  );
}

/** @deprecated Use AnalysisWindPanel + AnalysisChartsPanel */
export function AnalysisSidePanel(props: AnalysisPanelsProps) {
  return (
    <>
      <AnalysisWindPanel {...props} />
      <AnalysisChartsPanel {...props} />
    </>
  );
}

export type { EPWDataRow };
