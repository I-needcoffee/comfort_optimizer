import type { AnalysisMode, DomeWindShelterParams } from './cubeAnalysisConstants';
import {
  computeSunBlocksChunk,
  computeWindFactorsChunk,
  evaluateCellsImpacts,
  type DaylightHour,
  type SensorPoint,
  type SolidCell,
} from './cubeAnalysisEngine';

export type CubeWorkerPayload =
  | {
      type: 'sunBlocks';
      ciStart: number;
      ciEnd: number;
      hours: DaylightHour[];
      sensors: SensorPoint[];
      cells: SolidCell[];
    }
  | {
      type: 'windFactors';
      ciStart: number;
      ciEnd: number;
      hours: DaylightHour[];
      sensors: SensorPoint[];
      cells: SolidCell[];
      shelter: DomeWindShelterParams;
    }
  | {
      type: 'evaluate';
      indices: number[];
      hours: DaylightHour[];
      sensors: SensorPoint[];
      cells: SolidCell[];
      mode: AnalysisMode;
      sunBlocksChunk: Float32Array;
      windFactorsChunk: Float32Array;
      baselineUtci: Float32Array;
    };

export type CubeWorkerRequest = CubeWorkerPayload & { id: number };

export type CubeWorkerResponse =
  | { id: number; type: 'sunBlocks'; ciStart: number; ciEnd: number; data: Float32Array }
  | { id: number; type: 'windFactors'; ciStart: number; ciEnd: number; data: Float32Array }
  | {
      id: number;
      type: 'evaluate';
      results: { index: number; solarImpact: number; windImpact: number; impact: number }[];
    }
  | { id: number; type: 'error'; message: string };

self.onmessage = (ev: MessageEvent<CubeWorkerRequest>) => {
  const msg = ev.data;
  try {
    switch (msg.type) {
      case 'sunBlocks': {
        const data = computeSunBlocksChunk(
          msg.hours,
          msg.sensors,
          msg.cells,
          msg.ciStart,
          msg.ciEnd,
        );
        const res: CubeWorkerResponse = {
          id: msg.id,
          type: 'sunBlocks',
          ciStart: msg.ciStart,
          ciEnd: msg.ciEnd,
          data,
        };
        self.postMessage(res, { transfer: [data.buffer] });
        break;
      }
      case 'windFactors': {
        const data = computeWindFactorsChunk(
          msg.hours,
          msg.sensors,
          msg.cells,
          msg.ciStart,
          msg.ciEnd,
          msg.shelter,
        );
        const res: CubeWorkerResponse = {
          id: msg.id,
          type: 'windFactors',
          ciStart: msg.ciStart,
          ciEnd: msg.ciEnd,
          data,
        };
        self.postMessage(res, { transfer: [data.buffer] });
        break;
      }
      case 'evaluate': {
        const subsetCells = msg.indices.map(i => msg.cells[i]!);
        const results = evaluateCellsImpacts(
          msg.indices,
          msg.hours,
          msg.sensors,
          subsetCells,
          msg.mode,
          msg.sunBlocksChunk,
          msg.windFactorsChunk,
          msg.baselineUtci,
        );
        const res: CubeWorkerResponse = { id: msg.id, type: 'evaluate', results };
        self.postMessage(res);
        break;
      }
      default:
        throw new Error('Unknown worker task');
    }
  } catch (err) {
    const res: CubeWorkerResponse = {
      id: msg.id,
      type: 'error',
      message: err instanceof Error ? err.message : String(err),
    };
    self.postMessage(res);
  }
};
