import type { ReactNode } from 'react';

interface ChartCardShellProps {
  bodyHeight?: number;
  /** Grow to fill parent stack (analysis side panels). */
  fillHeight?: boolean;
  children: ReactNode;
}

/** Minimal chart frame — no extra header (charts use their own toolbar). */
export function ChartCardShell({ bodyHeight, fillHeight, children }: ChartCardShellProps) {
  return (
    <div
      className={`comfort-chart-card flex min-h-0 flex-shrink-0 flex-col overflow-hidden rounded-lg border border-gray-200/90 bg-white shadow-[1px_1px_0_0_rgba(0,0,0,0.05)]${fillHeight ? ' flex-1' : ''}`}
    >
      <div
        className={`comfort-chart-card-body min-h-0 overflow-hidden${fillHeight ? ' flex flex-1 flex-col' : ''}`}
        style={
          !fillHeight && bodyHeight != null
            ? { height: bodyHeight, flex: '0 0 auto', maxHeight: bodyHeight }
            : undefined
        }
      >
        <div className="flex h-full min-h-0 w-full flex-col">{children}</div>
      </div>
    </div>
  );
}
