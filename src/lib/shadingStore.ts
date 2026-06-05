import type { EPWDataRow } from './epwParser';

let transmissionByKey: Record<string, number> = {};

export function rowTransmissionKey(row: Pick<EPWDataRow, 'month' | 'day' | 'hour'>): string {
  return `${row.month}-${row.day}-${row.hour}`;
}

export function setTransmissionMap(map: Record<string, number>): void {
  transmissionByKey = map;
}

export function getTransmissionForRow(row: Pick<EPWDataRow, 'month' | 'day' | 'hour'>): number {
  return transmissionByKey[rowTransmissionKey(row)] ?? 1;
}

export function readTransmissionMap(): Record<string, number> {
  return transmissionByKey;
}

/** Vanilla app.js dispatches this after louvers / geometry change. */
export const COMFORT_SHADING_EVENT = 'comfort-shading-update';

export function subscribeShadingUpdates(onUpdate: (map: Record<string, number>) => void): () => void {
  const handler = (event: Event) => {
    const detail = (event as CustomEvent<{ transmissionByKey?: Record<string, number> }>).detail;
    if (detail?.transmissionByKey) {
      transmissionByKey = detail.transmissionByKey;
      onUpdate(detail.transmissionByKey);
    }
  };
  window.addEventListener(COMFORT_SHADING_EVENT, handler);
  return () => window.removeEventListener(COMFORT_SHADING_EVENT, handler);
}
