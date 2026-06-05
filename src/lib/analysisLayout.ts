/** Minimum width (px) reserved for the center dome column when side panels are open. */
export const ANALYSIS_DOME_MIN_WIDTH = 280;

/** Side column share of viewport width when open (each). */
export const ANALYSIS_SIDE_COLUMN_RATIO = 0.25;

export type AnalysisLayoutMetrics = {
  windPanelWidth: number;
  chartsPanelWidth: number;
  domeWidth: number;
};

function panelOpen(gridEl: HTMLElement, key: 'windPanel' | 'chartsPanel'): boolean {
  return gridEl.dataset[key] !== 'closed';
}

/**
 * Three-column analysis layout: 25% wind | 50% dome | 25% sun (when both sides open).
 * Collapsed side columns go to 0 — dome expands to fill the freed space.
 */
export function measureAnalysisLayout(gridEl: HTMLElement): AnalysisLayoutMetrics {
  const w = Math.max(0, gridEl.clientWidth);
  const root = document.documentElement;
  const windOpen = panelOpen(gridEl, 'windPanel');
  const chartsOpen = panelOpen(gridEl, 'chartsPanel');

  let leftW = windOpen ? Math.round(w * ANALYSIS_SIDE_COLUMN_RATIO) : 0;
  let rightW = chartsOpen ? Math.round(w * ANALYSIS_SIDE_COLUMN_RATIO) : 0;
  let domeWidth = Math.max(ANALYSIS_DOME_MIN_WIDTH, w - leftW - rightW);

  const centerMin = Math.max(ANALYSIS_DOME_MIN_WIDTH, Math.round(w * 0.5));
  if (windOpen && chartsOpen && domeWidth < centerMin) {
    const sideBudget = Math.max(0, w - centerMin);
    leftW = Math.floor(sideBudget / 2);
    rightW = sideBudget - leftW;
    domeWidth = w - leftW - rightW;
  }

  root.style.setProperty('--wind-panel-width', `${leftW}px`);
  root.style.setProperty('--charts-panel-width', `${rightW}px`);
  root.style.setProperty('--analysis-dome-min-width', `${Math.min(domeWidth, centerMin)}px`);

  document.body.classList.remove('analysis-layout-stack');

  return { windPanelWidth: leftW, chartsPanelWidth: rightW, domeWidth };
}

export function clearAnalysisLayout() {
  document.body.classList.remove('analysis-layout-stack');
}
