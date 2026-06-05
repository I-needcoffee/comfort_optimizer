import { useLayoutEffect, useRef, useState } from 'react';
import {
  clearAnalysisLayout,
  measureAnalysisLayout,
  type AnalysisLayoutMetrics,
} from '../lib/analysisLayout';

/** Observe the analysis grid and publish panel widths / stack mode on :root. */
export function useAnalysisLayout() {
  const gridRef = useRef<HTMLDivElement>(null);
  const [layout, setLayout] = useState<AnalysisLayoutMetrics | null>(null);

  useLayoutEffect(() => {
    const run = () => {
      const el = gridRef.current;
      if (!el) return;
      setLayout(measureAnalysisLayout(el));
      window.dispatchEvent(new Event('analysis-layout-changed'));
    };

    run();
    const ro = new ResizeObserver(run);
    const el = gridRef.current;
    if (el) ro.observe(el);
    window.addEventListener('resize', run);
    window.addEventListener('analysis-layout-changed', run);

    return () => {
      ro.disconnect();
      window.removeEventListener('resize', run);
      window.removeEventListener('analysis-layout-changed', run);
      clearAnalysisLayout();
    };
  }, []);

  return { gridRef, layout };
}
