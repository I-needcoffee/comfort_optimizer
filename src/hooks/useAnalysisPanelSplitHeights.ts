import { useLayoutEffect, useState, type RefObject } from 'react';

const STACK_GAP_PX = 8;
const MIN_SLOT_PX = 140;

/**
 * Divide a panel's client height among chart slots (never measure the stack itself).
 */
export function useAnalysisPanelSplitHeights(
  panelRef: RefObject<HTMLElement | null>,
  ratios: readonly number[],
): number[] {
  const [heights, setHeights] = useState(() =>
    ratios.map(r => Math.max(MIN_SLOT_PX, Math.round(320 * r))),
  );

  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;

    const measure = () => {
      const style = getComputedStyle(panel);
      const padY =
        (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
      const total = panel.clientHeight - padY;
      if (total <= 0) return;

      const gaps = STACK_GAP_PX * Math.max(0, ratios.length - 1);
      const available = Math.max(0, total - gaps);
      const sum = ratios.reduce((a, b) => a + b, 0) || 1;
      const next = ratios.map(r =>
        Math.max(MIN_SLOT_PX, Math.floor((available * r) / sum)),
      );
      setHeights(prev => {
        if (prev.length === next.length && prev.every((h, i) => h === next[i])) return prev;
        queueMicrotask(() => window.dispatchEvent(new Event('analysis-layout-changed')));
        return next;
      });
    };

    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(panel);
    window.addEventListener('analysis-layout-changed', measure);
    window.addEventListener('resize', measure);
    return () => {
      ro.disconnect();
      window.removeEventListener('analysis-layout-changed', measure);
      window.removeEventListener('resize', measure);
    };
  }, [panelRef, ratios]);

  return heights;
}
