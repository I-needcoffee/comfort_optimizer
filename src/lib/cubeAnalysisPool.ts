import type { AnalysisMode, DomeWindShelterParams } from './cubeAnalysisConstants';
import type { CubeWorkerPayload, CubeWorkerRequest, CubeWorkerResponse } from './cubeAnalysis.worker';
import {
  computeSunBlocksChunk,
  computeWindFactorsChunk,
  evaluateCellsImpacts,
  mergeFactorChunk,
  extractFactorChunk,
  type DaylightHour,
  type SensorPoint,
  type SolidCell,
} from './cubeAnalysisEngine';

type WorkerSlot = {
  worker: Worker;
  busy: boolean;
  queue: { req: CubeWorkerRequest; resolve: (r: CubeWorkerResponse) => void; reject: (e: Error) => void }[];
};

let pool: WorkerSlot[] | null = null;
let poolFailed = false;
let nextMsgId = 0;

export function analysisWorkerCount(): number {
  if (typeof navigator === 'undefined') return 1;
  const cores = navigator.hardwareConcurrency ?? 4;
  return Math.max(1, Math.min(8, cores - 1));
}

function createPool(): WorkerSlot[] {
  const n = analysisWorkerCount();
  const slots: WorkerSlot[] = [];
  for (let i = 0; i < n; i++) {
    const worker = new Worker(new URL('./cubeAnalysis.worker.ts', import.meta.url), {
      type: 'module',
    });
    const slot: WorkerSlot = { worker, busy: false, queue: [] };
    worker.onmessage = (ev: MessageEvent<CubeWorkerResponse>) => {
      const pending = slot.queue.shift();
      pending?.resolve(ev.data);
      slot.busy = false;
      drain(slot);
    };
    worker.onerror = () => {
      const pending = slot.queue.shift();
      pending?.reject(new Error('Analysis worker failed'));
      slot.busy = false;
      drain(slot);
    };
    slots.push(slot);
    drain(slot);
  }
  return slots;
}

function drain(slot: WorkerSlot) {
  if (slot.busy || !slot.queue.length) return;
  slot.busy = true;
  slot.worker.postMessage(slot.queue[0]!.req);
}

function runOnWorker(req: CubeWorkerPayload): Promise<CubeWorkerResponse> {
  if (poolFailed) return Promise.reject(new Error('pool unavailable'));
  if (!pool) pool = createPool();
  const id = nextMsgId++;
  const full: CubeWorkerRequest = { ...req, id };
  return new Promise((resolve, reject) => {
    const slot = pool!.reduce((best, s) =>
      s.queue.length < best.queue.length ? s : best,
    );
    slot.queue.push({ req: full, resolve, reject });
    drain(slot);
  });
}

function cellRanges(nC: number, nWorkers: number): { start: number; end: number }[] {
  const chunk = Math.ceil(nC / nWorkers);
  const ranges: { start: number; end: number }[] = [];
  for (let i = 0; i < nWorkers; i++) {
    const start = i * chunk;
    const end = Math.min(nC, start + chunk);
    if (start < end) ranges.push({ start, end });
  }
  return ranges;
}

export function useParallelAnalysis(): boolean {
  return typeof Worker !== 'undefined' && !poolFailed && analysisWorkerCount() > 1;
}

export async function parallelSunBlocks(
  hours: DaylightHour[],
  sensors: SensorPoint[],
  cells: SolidCell[],
): Promise<Float32Array> {
  const nH = hours.length;
  const nS = sensors.length;
  const nC = cells.length;
  const out = new Float32Array(nH * nC * nS);
  const ranges = cellRanges(nC, analysisWorkerCount());

  if (!useParallelAnalysis()) {
    for (const { start, end } of ranges) {
      const chunk = computeSunBlocksChunk(hours, sensors, cells, start, end);
      mergeFactorChunk(out, chunk, nH, nC, nS, start, end);
    }
    return out;
  }

  try {
    const responses = await Promise.all(
      ranges.map(({ start, end }) =>
        runOnWorker({ type: 'sunBlocks', ciStart: start, ciEnd: end, hours, sensors, cells }).then(
          r => {
            if (r.type === 'error') throw new Error(r.message);
            return r;
          },
        ),
      ),
    );
    for (const r of responses) {
      if (r.type !== 'sunBlocks') continue;
      mergeFactorChunk(out, r.data, nH, nC, nS, r.ciStart, r.ciEnd);
    }
    return out;
  } catch {
    poolFailed = true;
    pool?.forEach(s => s.worker.terminate());
    pool = null;
    return parallelSunBlocks(hours, sensors, cells);
  }
}

export async function parallelWindFactors(
  hours: DaylightHour[],
  sensors: SensorPoint[],
  cells: SolidCell[],
  shelter: DomeWindShelterParams,
): Promise<Float32Array> {
  const nH = hours.length;
  const nS = sensors.length;
  const nC = cells.length;
  const out = new Float32Array(nH * nC * nS);
  const ranges = cellRanges(nC, analysisWorkerCount());

  if (!useParallelAnalysis()) {
    for (const { start, end } of ranges) {
      const chunk = computeWindFactorsChunk(hours, sensors, cells, start, end, shelter);
      mergeFactorChunk(out, chunk, nH, nC, nS, start, end);
    }
    return out;
  }

  try {
    const responses = await Promise.all(
      ranges.map(({ start, end }) =>
        runOnWorker({
          type: 'windFactors',
          ciStart: start,
          ciEnd: end,
          hours,
          sensors,
          cells,
          shelter,
        }).then(r => {
          if (r.type === 'error') throw new Error(r.message);
          return r;
        }),
      ),
    );
    for (const r of responses) {
      if (r.type !== 'windFactors') continue;
      mergeFactorChunk(out, r.data, nH, nC, nS, r.ciStart, r.ciEnd);
    }
    return out;
  } catch {
    poolFailed = true;
    pool?.forEach(s => s.worker.terminate());
    pool = null;
    return parallelWindFactors(hours, sensors, cells, shelter);
  }
}

export async function parallelEvaluateCells(
  hours: DaylightHour[],
  sensors: SensorPoint[],
  cells: SolidCell[],
  mode: AnalysisMode,
  sunBlocks: Float32Array,
  windFactors: Float32Array,
  baselineUtci: Float32Array,
  onProgress?: (done: number, total: number) => void,
): Promise<{ index: number; solarImpact: number; windImpact: number; impact: number }[]> {
  const nH = hours.length;
  const nS = sensors.length;
  const nC = cells.length;
  const indices = Array.from({ length: nC }, (_, i) => i);
  const ranges = cellRanges(nC, analysisWorkerCount());

  const runSync = () => {
    const all: { index: number; solarImpact: number; windImpact: number; impact: number }[] = [];
    for (const { start, end } of ranges) {
      const chunkIndices = indices.slice(start, end);
      const subset = chunkIndices.map(i => cells[i]!);
      const sunChunk = extractFactorChunk(sunBlocks, nH, nC, nS, chunkIndices);
      const windChunk = extractFactorChunk(windFactors, nH, nC, nS, chunkIndices);
      all.push(
        ...evaluateCellsImpacts(
          chunkIndices,
          hours,
          sensors,
          subset,
          mode,
          sunChunk,
          windChunk,
          baselineUtci,
        ),
      );
      onProgress?.(all.length, nC);
    }
    return all;
  };

  if (!useParallelAnalysis()) return runSync();

  try {
    const tasks = ranges.map(async ({ start, end }) => {
      const chunkIndices = indices.slice(start, end);
      const sunChunk = extractFactorChunk(sunBlocks, nH, nC, nS, chunkIndices);
      const windChunk = extractFactorChunk(windFactors, nH, nC, nS, chunkIndices);
      const r = await runOnWorker({
        type: 'evaluate',
        indices: chunkIndices,
        hours,
        sensors,
        cells,
        mode,
        sunBlocksChunk: sunChunk,
        windFactorsChunk: windChunk,
        baselineUtci,
      });
      if (r.type === 'error') throw new Error(r.message);
      if (r.type !== 'evaluate') throw new Error('Unexpected worker response');
      return r.results;
    });

    const parts = await Promise.all(tasks);
    const all = parts.flat().sort((a, b) => a.index - b.index);
    onProgress?.(nC, nC);
    return all;
  } catch {
    poolFailed = true;
    pool?.forEach(s => s.worker.terminate());
    pool = null;
    return runSync();
  }
}
