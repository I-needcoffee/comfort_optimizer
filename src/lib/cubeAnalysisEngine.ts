import SunCalc from 'suncalc';
import type { EPWDataRow, EPWMetadata } from './epwParser';
import {
  calcUTCI,
  classifyUTCI,
  estimateMeanRadiantTemp,
  UTCI_COMFORT_LOW_C,
  UTCI_HOT_C,
} from './comfortUtci';
import {
  CELLS_PER_EDGE,
  CUBE_FACES,
  CUBE_M,
  DEFAULT_DOME_WIND_SHELTER,
  DOME_ICOSPHERE_SUBDIVISIONS,
  DOME_RADIUS_M,
  DEFAULT_OCCUPIED,
  type AnalysisMode,
  type CubeFace,
  type DomeWindShelterParams,
} from './cubeAnalysisConstants';
import {
  buildIcosphereAdjacency,
  buildIcosphereTriangles,
  pointInSphericalTriangle,
  sphericalTriangleSolidAngle,
  type SphericalTriangle,
  type UnitVec3,
} from './domeIcosphere';

/**
 * Site axes (match design-mode Three.js / SunCalc in app.js):
 * - X: west (−) → east (+), Z: south (−) → north (+), Y: up
 * - Dome: hemisphere radius DOME_RADIUS_M, base on deck (y = 0), center at origin
 * Sun vector: x = cos(alt)·sin(−az), z = cos(alt)·cos(−az), y = sin(alt)
 * Wind-from: x = sin(wd), z = −cos(wd) (EPW meteorological °).
 */

export interface SolidCell {
  id: string;
  face: CubeFace;
  ix: number;
  iz: number;
  x: number;
  y: number;
  z: number;
  span: number;
  nx: number;
  ny: number;
  nz: number;
  /** Radians: azimuth from +Z (south), colatitude from +Y zenith. */
  phiLo: number;
  phiHi: number;
  colatLo: number;
  colatHi: number;
  /** Triangle corners on the sphere (metres), equal-area icosphere patch. */
  tri: [[number, number, number], [number, number, number], [number, number, number]];
}

export interface SensorPoint {
  x: number;
  z: number;
  ix: number;
  iz: number;
}

export interface DaylightHour {
  row: EPWDataRow;
  sunVector: { x: number; y: number; z: number };
  rad: number;
}

export interface CellImpactResult extends SolidCell {
  impact: number;
  solarImpact: number;
  windImpact: number;
}

export interface SunHourScore {
  month: number;
  hour: number;
  helpful: number;
  harmful: number;
  score: number;
}

export interface WindDirectionScore {
  directionDeg: number;
  helpful: number;
  harmful: number;
}

export interface CubeAnalysisResult {
  baselineComfort: number;
  cells: CellImpactResult[];
  sunHours: SunHourScore[];
  windHelpful: WindDirectionScore[];
  windHarmful: WindDirectionScore[];
}

function rowInOccupied(row: EPWDataRow, occ = DEFAULT_OCCUPIED) {
  const monthMatch =
    occ.startMonth <= occ.endMonth
      ? row.month >= occ.startMonth && row.month <= occ.endMonth
      : row.month >= occ.startMonth || row.month <= occ.endMonth;
  return monthMatch && row.hour >= occ.startHour && row.hour <= occ.endHour;
}

export function buildDaylightHours(
  data: EPWDataRow[],
  meta: EPWMetadata,
  occ = DEFAULT_OCCUPIED,
): DaylightHour[] {
  const hours: DaylightHour[] = [];
  for (const row of data) {
    if (!rowInOccupied(row, occ)) continue;
    const date = new Date(row.year, row.month - 1, row.day, row.hour, 0);
    const sunPos = SunCalc.getPosition(date, meta.lat, meta.lng);
    if (sunPos.altitude <= 0.05) continue;
    hours.push({
      row,
      rad: (row.directNormalRadiation as number) ?? 0,
      sunVector: {
        x: Math.cos(sunPos.altitude) * Math.sin(-sunPos.azimuth),
        z: Math.cos(sunPos.altitude) * Math.cos(-sunPos.azimuth),
        y: Math.sin(sunPos.altitude),
      },
    });
  }
  return hours;
}

/** Single evaluation point at patio center (ground). */
export function buildSensorGrid(): SensorPoint[] {
  return [{ x: 0, z: 0, ix: 0, iz: 0 }];
}

const SENSOR_Y = 0;

function scaleUnit(u: UnitVec3, r: number): [number, number, number] {
  return [u[0] * r, u[1] * r, u[2] * r];
}

function unitFromWorld(x: number, y: number, z: number, r: number): UnitVec3 {
  const len = Math.hypot(x, y, z) || r;
  return [x / len, y / len, z / len];
}

function trisToSolidCells(tris: SphericalTriangle[]): SolidCell[] {
  const R = DOME_RADIUS_M;
  const nSide = Math.ceil(Math.sqrt(tris.length));

  return tris.map((tri, i) => {
    const [ua, ub, uc] = tri;
    const a = scaleUnit(ua, R);
    const b = scaleUnit(ub, R);
    const c = scaleUnit(uc, R);
    const x = (a[0] + b[0] + c[0]) / 3;
    const y = (a[1] + b[1] + c[1]) / 3;
    const z = (a[2] + b[2] + c[2]) / 3;
    const nx = x / R;
    const ny = y / R;
    const nz = z / R;
    let phi = Math.atan2(x, z);
    if (phi < 0) phi += 2 * Math.PI;
    const colat = Math.acos(Math.min(1, Math.max(-1, ny)));
    const omega = sphericalTriangleSolidAngle(tri);
    const span = R * Math.sqrt(omega);

    return {
      id: `dome-${i}`,
      face: 'dome' as const,
      ix: i % nSide,
      iz: Math.floor(i / nSide),
      x,
      y,
      z,
      span,
      nx,
      ny,
      nz,
      phiLo: phi - 0.01,
      phiHi: phi + 0.01,
      colatLo: colat - 0.01,
      colatHi: colat + 0.01,
      tri: [a, b, c],
    };
  });
}

/** Equal-area icosphere triangles on the upper hemisphere (subdivision level in constants). */
export function buildSolidCells(subdivisions = DOME_ICOSPHERE_SUBDIVISIONS): SolidCell[] {
  return trisToSolidCells(buildIcosphereTriangles(subdivisions));
}

export function buildSolidCellsWithAdjacency(subdivisions = DOME_ICOSPHERE_SUBDIVISIONS): {
  cells: SolidCell[];
  neighbors: number[][];
} {
  const tris = buildIcosphereTriangles(subdivisions);
  return { cells: trisToSolidCells(tris), neighbors: buildIcosphereAdjacency(tris) };
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/** Laplacian-style blend across shared triangle edges (reduces patchy sun occlusion). */
function smoothFieldAcrossCells(
  values: Float32Array,
  neighbors: number[][],
  nH: number,
  nC: number,
  nS: number,
  blend = 0.38,
): Float32Array {
  const out = new Float32Array(values.length);
  for (let hi = 0; hi < nH; hi++) {
    for (let si = 0; si < nS; si++) {
      for (let ci = 0; ci < nC; ci++) {
        const idx = hi * nC * nS + ci * nS + si;
        let v = values[idx]!;
        let nbSum = 0;
        let nbN = 0;
        for (const ni of neighbors[ci] ?? []) {
          nbSum += values[hi * nC * nS + ni * nS + si]!;
          nbN++;
        }
        if (nbN > 0) v = (1 - blend) * v + blend * (nbSum / nbN);
        out[idx] = v;
      }
    }
  }
  return out;
}

/**
 * Merge independent solar and wind solid-surface scores (outdoor comfort analogue to
 * separate shading vs ventilation benefits). Same sign → mean; opposite sign → magnitude-weighted blend.
 */
export function combineSolidImpacts(solar: number, wind: number): number {
  const s = solar;
  const w = wind;
  if (Math.abs(s) < 1e-9 && Math.abs(w) < 1e-9) return 0;
  if (Math.abs(s) < 1e-9) return w;
  if (Math.abs(w) < 1e-9) return s;
  if (s * w >= 0) return (s + w) / 2;
  const ws = Math.abs(w);
  const ss = Math.abs(s);
  return (s * ss + w * ws) / (ss + ws);
}

function hitInPatch(hx: number, hy: number, hz: number, cell: SolidCell): boolean {
  const R = DOME_RADIUS_M;
  if (hy < 0.01) return false;
  const pu = unitFromWorld(hx, hy, hz, R);
  const tri: [UnitVec3, UnitVec3, UnitVec3] = [
    unitFromWorld(cell.tri[0][0], cell.tri[0][1], cell.tri[0][2], R),
    unitFromWorld(cell.tri[1][0], cell.tri[1][1], cell.tri[1][2], R),
    unitFromWorld(cell.tri[2][0], cell.tri[2][1], cell.tri[2][2], R),
  ];
  return pointInSphericalTriangle(pu, tri);
}

/** EPW meteorological wind FROM direction (°) → horizontal unit vector (matches app.js). */
export function windFromVector(windDirDeg: number | null | undefined) {
  if (windDirDeg == null || Number.isNaN(windDirDeg)) return null;
  const wd = (windDirDeg * Math.PI) / 180;
  return { x: Math.sin(wd), z: -Math.cos(wd) };
}

/** Wind-only UTCI (TMRT = air temp), same basis as wind roses. */
function sensorUtciWindOnly(row: EPWDataRow, windFactor: number): number | null {
  const ta = row.dryBulbTemperature as number;
  if (ta == null || Number.isNaN(ta)) return null;
  const rh = (row.relativeHumidity as number) ?? 50;
  const baseWind = Math.max(0.5, (row.windSpeed as number) ?? 0.5);
  const wind = Math.max(0.5, Math.min(17, baseWind * windFactor));
  return calcUTCI(ta, ta, wind, rh);
}

function solidSunBlock(
  sunVector: { x: number; y: number; z: number },
  sx: number,
  sy: number,
  sz: number,
  cell: SolidCell,
): number {
  const mag = Math.hypot(sunVector.x, sunVector.y, sunVector.z) || 1;
  const dx = sunVector.x / mag;
  const dy = sunVector.y / mag;
  const dz = sunVector.z / mag;
  if (dy <= 0.01) return 0;

  const { x: cx, y: cy, z: cz, nx, ny, nz, span } = cell;
  const facing = Math.max(0, nx * dx + ny * dy + nz * dz);
  if (facing < 0.02) return 0;

  const denom = facing;
  const t = (nx * (cx - sx) + ny * (cy - sy) + nz * (cz - sz)) / denom;
  if (t <= 0) return 0;

  const hx = sx + t * dx;
  const hy = sy + t * dy;
  const hz = sz + t * dz;
  if (hitInPatch(hx, hy, hz, cell)) {
    return Math.min(1, facing * 1.35);
  }

  const distCell = Math.hypot(cx - sx, cy - sy, cz - sz);
  const angRadius = Math.atan(span / Math.max(distCell, 0.12));
  const sunDir = [dx, dy, dz] as const;
  const cellDir = unitFromWorld(cx, cy, cz, DOME_RADIUS_M);
  const cosAng = Math.max(
    -1,
    Math.min(1, sunDir[0] * cellDir[0] + sunDir[1] * cellDir[1] + sunDir[2] * cellDir[2]),
  );
  const angToCenter = Math.acos(cosAng);
  const softLimit = angRadius * 2.2;
  if (angToCenter > softLimit) return 0;
  const soft = 1 - angToCenter / softLimit;
  return Math.min(1, facing * 1.15 * soft * soft);
}

/** Elevation angle (rad) of patch centroid above the ground sensor. */
function patchElevationFromSensor(cell: SolidCell, sy = SENSOR_Y): number {
  const horiz = Math.hypot(cell.x - 0, cell.z - 0);
  return Math.atan2(cell.y - sy, Math.max(horiz, 0.05));
}

/**
 * Wind shelter when a dome triangle is closed.
 * - Rim / low patches: vertical fence facing the wind (original model).
 * - Upper patches: partial “lid” for wind from that azimuth (reduced penetration / downwash).
 * - Optional surround wall height at patio edge raises the angle below which full fence logic applies.
 */
function solidWindFactor(
  windFrom: { x: number; z: number },
  sx: number,
  sz: number,
  cell: SolidCell,
  shelter: DomeWindShelterParams = DEFAULT_DOME_WIND_SHELTER,
): number {
  const wfLen = Math.hypot(windFrom.x, windFrom.z) || 1;
  const wx = windFrom.x / wfLen;
  const wz = windFrom.z / wfLen;

  const toCellX = cell.x - sx;
  const toCellZ = cell.z - sz;
  const horizDist = Math.hypot(toCellX, toCellZ);

  let upwindAlign = 0;
  if (horizDist > 0.12) {
    upwindAlign = (wx * toCellX + wz * toCellZ) / horizDist;
  } else {
    const azCell = Math.atan2(toCellX, toCellZ);
    const azWind = Math.atan2(wx, wz);
    let d = azCell - azWind;
    if (d > Math.PI) d -= 2 * Math.PI;
    if (d < -Math.PI) d += 2 * Math.PI;
    upwindAlign = Math.cos(d);
  }
  if (upwindAlign < 0.12) return 1;

  const nHoriz = Math.hypot(cell.nx, cell.nz) || 1e-6;
  const horizFacing = Math.max(0, (wx * cell.nx + wz * cell.nz) / nHoriz);

  const elev = patchElevationFromSensor(cell);
  const wallAngle = Math.atan2(
    Math.max(0, shelter.surroundWallHeightM),
    Math.max(0.5, shelter.surroundWallDistanceM),
  );

  const blendRad = 0.32;
  const t = smoothstep(0, 1, (elev - wallAngle) / blendRad);
  const rim = horizFacing * (1 - t);
  const lidSpan = Math.max(0.15, Math.PI / 2 - wallAngle);
  const lidT = Math.min(1, Math.max(0, (elev - wallAngle) / lidSpan));
  const lidShape = Math.sin(lidT * Math.PI);
  const lid = shelter.lidEffectMax * lidShape * t * (0.35 + 0.65 * upwindAlign);
  const effectiveness = rim + Math.max(horizFacing * 0.12 * (1 - t), lid);

  if (effectiveness < 0.05) return 1;

  const falloff = CUBE_M * 0.38;
  const block = Math.exp(-horizDist / falloff) * effectiveness;
  return 1 - Math.min(0.88, 0.88 * block);
}

function sensorUtciFromFactors(
  row: EPWDataRow,
  sunVector: { x: number; y: number; z: number },
  sensor: SensorPoint,
  sunBlock: number,
  windFactor: number,
) {
  const ta = row.dryBulbTemperature as number;
  if (ta == null || Number.isNaN(ta)) return null;
  const rh = (row.relativeHumidity as number) ?? 50;
  const baseWind = Math.max(0.5, (row.windSpeed as number) ?? 0.5);
  const wind = Math.max(0.5, Math.min(17, baseWind * windFactor));
  const ghi = (row.globalHorizontalRadiation as number) ?? 0;
  const trans = Math.max(0, Math.min(1, 1 - sunBlock));
  const tmrt = estimateMeanRadiantTemp(ta, ghi, wind, trans);
  return calcUTCI(ta, tmrt, wind, rh);
}

function sensorUtci(
  row: EPWDataRow,
  sunVector: { x: number; y: number; z: number },
  sensor: SensorPoint,
  cell: SolidCell | null,
  mode: 'solar' | 'wind' | 'both',
) {
  let sunBlock = 0;
  if (cell && (mode === 'solar' || mode === 'both')) {
    sunBlock = solidSunBlock(sunVector, sensor.x, SENSOR_Y, sensor.z, cell);
  }
  let windFactor = 1;
  if (cell && (mode === 'wind' || mode === 'both')) {
    const windFrom = windFromVector(row.windDirection as number);
    if (windFrom) {
      windFactor = solidWindFactor(windFrom, sensor.x, sensor.z, cell);
    }
  }
  return sensorUtciFromFactors(row, sunVector, sensor, sunBlock, windFactor);
}

function evaluateCellImpact(
  hours: DaylightHour[],
  sensors: SensorPoint[],
  cells: SolidCell[],
  cellIdx: number | null,
  mode: 'solar' | 'wind' | 'both',
  sunBlocks: Float32Array,
  windFactors: Float32Array,
  baselineUtci: Float32Array,
): number {
  const nS = sensors.length;
  const nC = cells.length;
  const cell = cellIdx != null ? cells[cellIdx] : null;
  let sum = 0;
  let weight = 0;

  for (let hi = 0; hi < hours.length; hi++) {
    const hour = hours[hi];
    const ws = (hour.row.windSpeed as number) ?? 0;
    if (mode === 'wind' && ws <= 0.2) continue;

    for (let si = 0; si < nS; si++) {
      const baseIdx = hi * nS + si;
      let sunBlock = 0;
      let windFactor = 1;
      if (cellIdx != null) {
        const factorIdx = hi * nC * nS + cellIdx * nS + si;
        if (mode === 'solar' || mode === 'both') sunBlock = sunBlocks[factorIdx];
        if (mode === 'wind' || mode === 'both') windFactor = windFactors[factorIdx];
      }

      if (mode === 'wind') {
        const uOpen = sensorUtciFromFactors(hour.row, hour.sunVector, sensors[si], 0, 1);
        const uSolid = sensorUtciFromFactors(
          hour.row,
          hour.sunVector,
          sensors[si],
          0,
          windFactor,
        );
        if (uOpen == null || uSolid == null) continue;
        const w = Math.max(0.2, ws);
        sum += (comfortDistance(uOpen) - comfortDistance(uSolid)) * w;
        weight += w;
        continue;
      }

      const u0 = baselineUtci[baseIdx];
      if (u0 == null || Number.isNaN(u0)) continue;

      const u1 =
        cellIdx == null
          ? u0
          : sensorUtciFromFactors(hour.row, hour.sunVector, sensors[si], sunBlock, windFactor);
      if (u1 == null || Number.isNaN(u1)) continue;

      sum += comfortDistance(u0) - comfortDistance(u1);
      weight += 1;
    }
  }
  return weight > 0 ? sum / weight : 0;
}

/** Sun-block factors for a contiguous cell index range (parallel worker chunk). */
export function computeSunBlocksChunk(
  hours: DaylightHour[],
  sensors: SensorPoint[],
  cells: SolidCell[],
  ciStart: number,
  ciEnd: number,
): Float32Array {
  const nH = hours.length;
  const nS = sensors.length;
  const chunkCells = ciEnd - ciStart;
  const out = new Float32Array(nH * chunkCells * nS);
  for (let hi = 0; hi < nH; hi++) {
    const sun = hours[hi].sunVector;
    for (let ci = ciStart; ci < ciEnd; ci++) {
      const cell = cells[ci];
      const local = ci - ciStart;
      for (let si = 0; si < nS; si++) {
        const s = sensors[si];
        out[hi * chunkCells * nS + local * nS + si] = solidSunBlock(
          sun,
          s.x,
          SENSOR_Y,
          s.z,
          cell,
        );
      }
    }
  }
  return out;
}

/** Wind factors for a contiguous cell index range (parallel worker chunk). */
export function computeWindFactorsChunk(
  hours: DaylightHour[],
  sensors: SensorPoint[],
  cells: SolidCell[],
  ciStart: number,
  ciEnd: number,
  shelter: DomeWindShelterParams = DEFAULT_DOME_WIND_SHELTER,
): Float32Array {
  const nH = hours.length;
  const nS = sensors.length;
  const chunkCells = ciEnd - ciStart;
  const out = new Float32Array(nH * chunkCells * nS);
  for (let hi = 0; hi < nH; hi++) {
    const windFrom = windFromVector(hours[hi].row.windDirection as number);
    for (let ci = ciStart; ci < ciEnd; ci++) {
      const cell = cells[ci];
      const local = ci - ciStart;
      for (let si = 0; si < nS; si++) {
        const s = sensors[si];
        out[hi * chunkCells * nS + local * nS + si] =
          windFrom == null ? 1 : solidWindFactor(windFrom, s.x, s.z, cell, shelter);
      }
    }
  }
  return out;
}

export function mergeFactorChunk(
  full: Float32Array,
  chunk: Float32Array,
  nH: number,
  nC: number,
  nS: number,
  ciStart: number,
  ciEnd: number,
): void {
  const chunkCells = ciEnd - ciStart;
  for (let hi = 0; hi < nH; hi++) {
    for (let ci = ciStart; ci < ciEnd; ci++) {
      const local = ci - ciStart;
      for (let si = 0; si < nS; si++) {
        full[hi * nC * nS + ci * nS + si] = chunk[hi * chunkCells * nS + local * nS + si]!;
      }
    }
  }
}

/** Compact sun/wind factors for a subset of cells (evaluate worker payload). */
export function extractFactorChunk(
  full: Float32Array,
  nH: number,
  nC: number,
  nS: number,
  indices: number[],
): Float32Array {
  const chunkCells = indices.length;
  const out = new Float32Array(nH * chunkCells * nS);
  for (let hi = 0; hi < nH; hi++) {
    for (let k = 0; k < chunkCells; k++) {
      const ci = indices[k]!;
      for (let si = 0; si < nS; si++) {
        out[hi * chunkCells * nS + k * nS + si] = full[hi * nC * nS + ci * nS + si]!;
      }
    }
  }
  return out;
}

export function evaluateCellsImpacts(
  indices: number[],
  hours: DaylightHour[],
  sensors: SensorPoint[],
  subsetCells: SolidCell[],
  mode: AnalysisMode,
  sunBlocksChunk: Float32Array,
  windFactorsChunk: Float32Array,
  baselineUtci: Float32Array,
): { index: number; solarImpact: number; windImpact: number; impact: number }[] {
  const results: { index: number; solarImpact: number; windImpact: number; impact: number }[] = [];
  for (let local = 0; local < subsetCells.length; local++) {
    const solarImpact = evaluateCellImpact(
      hours,
      sensors,
      subsetCells,
      local,
      'solar',
      sunBlocksChunk,
      windFactorsChunk,
      baselineUtci,
    );
    const windImpact = evaluateCellImpact(
      hours,
      sensors,
      subsetCells,
      local,
      'wind',
      sunBlocksChunk,
      windFactorsChunk,
      baselineUtci,
    );
    let impact: number;
    if (mode === 'solar') impact = solarImpact;
    else if (mode === 'wind') impact = windImpact;
    else impact = combineSolidImpacts(solarImpact, windImpact);
    results.push({ index: indices[local]!, solarImpact, windImpact, impact });
  }
  return results;
}

function precomputeBaselineUtci(hours: DaylightHour[], sensors: SensorPoint[]): Float32Array {
  const nH = hours.length;
  const nS = sensors.length;
  const out = new Float32Array(nH * nS);
  for (let hi = 0; hi < nH; hi++) {
    const hour = hours[hi];
    for (let si = 0; si < nS; si++) {
      const u = sensorUtciFromFactors(hour.row, hour.sunVector, sensors[si], 0, 1);
      out[hi * nS + si] = u ?? NaN;
    }
  }
  return out;
}

/** Legacy comfort % — used for dock baseline label. */
function evaluateComfort(
  hours: DaylightHour[],
  sensors: SensorPoint[],
  cell: SolidCell | null,
  mode: 'solar' | 'wind' | 'both',
) {
  const acc = sensors.map(() => ({ comfort: 0, total: 0 }));
  for (const hour of hours) {
    for (let i = 0; i < sensors.length; i++) {
      const utci = sensorUtci(hour.row, hour.sunVector, sensors[i], cell, mode);
      if (utci == null || Number.isNaN(utci)) continue;
      acc[i].total++;
      if (classifyUTCI(utci) === 'comfort') acc[i].comfort++;
    }
  }
  let sum = 0;
  for (const s of acc) {
    sum += s.total > 0 ? (s.comfort / s.total) * 100 : 0;
  }
  return sum / sensors.length;
}

function comfortDistance(utci: number) {
  if (utci >= UTCI_COMFORT_LOW_C && utci <= UTCI_HOT_C) return 0;
  if (utci < UTCI_COMFORT_LOW_C) return UTCI_COMFORT_LOW_C - utci;
  return utci - UTCI_HOT_C;
}

export function computeSunHourScores(hours: DaylightHour[]): SunHourScore[] {
  const map = new Map<string, SunHourScore>();
  for (const hour of hours) {
    const row = hour.row;
    const ta = row.dryBulbTemperature as number;
    if (ta == null) continue;
    const rh = (row.relativeHumidity as number) ?? 50;
    const ws = Math.max(0.5, (row.windSpeed as number) ?? 0.5);
    const ghi = (row.globalHorizontalRadiation as number) ?? 0;
    const utciOpen = calcUTCI(ta, estimateMeanRadiantTemp(ta, ghi, ws, 1), ws, rh);
    const utciShaded = calcUTCI(ta, estimateMeanRadiantTemp(ta, ghi, ws, 0.15), ws, rh);
    let helpful = 0;
    let harmful = 0;
    const openDist = comfortDistance(utciOpen);
    const shadedDist = comfortDistance(utciShaded);
    const shadeRelief = openDist - shadedDist;
    if (shadeRelief > 0) helpful = shadeRelief * (ghi / 400);
    else harmful = -shadeRelief * (ghi / 400);
    const key = `${row.month}-${row.hour}`;
    const prev = map.get(key) ?? { month: row.month, hour: row.hour, helpful: 0, harmful: 0, score: 0 };
    prev.helpful += helpful;
    prev.harmful += harmful;
    prev.score += helpful - harmful;
    map.set(key, prev);
  }
  return Array.from(map.values());
}

export function computeWindRoses(hours: DaylightHour[]): {
  helpful: WindDirectionScore[];
  harmful: WindDirectionScore[];
} {
  const bins = 16;
  const helpful = Array.from({ length: bins }, (_, i) => ({
    directionDeg: (i * 360) / bins,
    helpful: 0,
    harmful: 0,
  }));
  const harmful = helpful.map(b => ({ ...b, helpful: 0, harmful: 0 }));

  for (const hour of hours) {
    const row = hour.row;
    const wd = row.windDirection as number;
    const ws = (row.windSpeed as number) ?? 0;
    if (wd == null || Number.isNaN(wd) || ws <= 0.2) continue;
    const ta = row.dryBulbTemperature as number;
    if (ta == null) continue;
    const rh = (row.relativeHumidity as number) ?? 50;
    const utciWind = calcUTCI(ta, ta, Math.max(0.5, ws), rh);
    const utciCalm = calcUTCI(ta, ta, 0.5, rh);
    const delta = comfortDistance(utciCalm) - comfortDistance(utciWind);
    const bin = Math.floor(((wd % 360) / 360) * bins) % bins;
    const weight = ws;
    if (delta > 0) {
      helpful[bin].helpful += delta * weight;
    } else {
      harmful[bin].harmful += -delta * weight;
    }
  }
  return { helpful, harmful };
}

export type CubeAnalysisOptions = {
  windShelter?: Partial<DomeWindShelterParams>;
  icosphereSubdivisions?: number;
};

export async function runCubeAnalysis(
  data: EPWDataRow[],
  meta: EPWMetadata,
  mode: AnalysisMode,
  onProgress?: (pct: number, detail: string) => void,
  options?: CubeAnalysisOptions,
): Promise<CubeAnalysisResult> {
  const { parallelSunBlocks, parallelWindFactors, parallelEvaluateCells, analysisWorkerCount } =
    await import('./cubeAnalysisPool');

  const hours = buildDaylightHours(data, meta);
  const sensors = buildSensorGrid();
  const subdivisions = options?.icosphereSubdivisions ?? DOME_ICOSPHERE_SUBDIVISIONS;
  const { cells, neighbors } = buildSolidCellsWithAdjacency(subdivisions);
  const nH = hours.length;
  const nS = sensors.length;
  const nC = cells.length;
  const workers = analysisWorkerCount();

  const windShelter: DomeWindShelterParams = {
    ...DEFAULT_DOME_WIND_SHELTER,
    ...options?.windShelter,
  };

  onProgress?.(0.05, `Precomputing sun blocks (${workers} threads)…`);
  let sunBlocks = await parallelSunBlocks(hours, sensors, cells);
  sunBlocks = smoothFieldAcrossCells(sunBlocks, neighbors, nH, nC, nS, 0.38);

  onProgress?.(0.35, `Precomputing wind factors (${workers} threads)…`);
  const windFactors = await parallelWindFactors(hours, sensors, cells, windShelter);
  const baselineUtci = precomputeBaselineUtci(hours, sensors);

  const baseline = evaluateComfort(hours, sensors, null, 'both');

  onProgress?.(0.45, `Scoring ${nC} panels (${workers} threads)…`);
  const impacts = await parallelEvaluateCells(
    hours,
    sensors,
    cells,
    mode,
    sunBlocks,
    windFactors,
    baselineUtci,
    (done, total) => {
      onProgress?.(0.45 + (0.5 * done) / total, `${done} / ${total} surfaces`);
    },
  );

  const impactByIndex = new Map(impacts.map(r => [r.index, r]));
  const results: CellImpactResult[] = cells.map((cell, i) => {
    const r = impactByIndex.get(i)!;
    return { ...cell, impact: r.impact, solarImpact: r.solarImpact, windImpact: r.windImpact };
  });

  onProgress?.(0.97, 'Building chart summaries…');
  const windRoses = computeWindRoses(hours);
  return {
    baselineComfort: baseline,
    cells: results,
    sunHours: computeSunHourScores(hours),
    windHelpful: windRoses.helpful,
    windHarmful: windRoses.harmful,
  };
}

function lerpRgb(a: [number, number, number], b: [number, number, number], t: number) {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ] as [number, number, number];
}

const IMPACT_BLUE_STOPS: [number, number, number][] = [
  [255, 255, 255],
  [219, 234, 254],
  [191, 219, 254],
  [147, 197, 253],
  [96, 165, 250],
  [37, 99, 235],
  [30, 64, 175],
];

const IMPACT_ORANGE_STOPS: [number, number, number][] = [
  [255, 255, 255],
  [254, 249, 195],
  [253, 224, 71],
  [251, 191, 36],
  [249, 115, 22],
  [234, 88, 12],
  [194, 65, 12],
];

/** RGB diverging ramp: blue = open helps, white = neutral, orange = close helps. */
export function impactColorRgb(
  impact: number,
  maxPositive: number,
  maxNegative: number,
): [number, number, number] {
  if (Math.abs(impact) < 1e-9) return [255, 255, 255];

  const mp = Math.max(maxPositive, 0.001);
  const mn = Math.max(maxNegative, 0.001);
  const ramp = impact > 0 ? IMPACT_ORANGE_STOPS : IMPACT_BLUE_STOPS;
  const t = impact > 0 ? Math.min(1, impact / mp) : Math.min(1, Math.abs(impact) / mn);
  const seg = t * (ramp.length - 1);
  const i = Math.min(ramp.length - 2, Math.floor(seg));
  const f = seg - i;
  return lerpRgb(ramp[i]!, ramp[i + 1]!, f);
}

/** Normalized impact in [-1, 1] for disc size / opacity. */
export function impactNormalized(
  impact: number,
  maxPositive: number,
  maxNegative: number,
): number {
  if (Math.abs(impact) < 1e-9) return 0;
  const mp = Math.max(maxPositive, 0.001);
  const mn = Math.max(maxNegative, 0.001);
  return impact > 0 ? Math.min(1, impact / mp) : -Math.min(1, Math.abs(impact) / mn);
}

/** Disc radius scale: 1 = full patch width (close helps), 0.1 = most open. */
export function impactDiscScale(
  impact: number,
  maxPositive: number,
  maxNegative: number,
): number {
  const n = impactNormalized(impact, maxPositive, maxNegative);
  return 0.1 + 0.9 * ((n + 1) / 2);
}

/** Strong signal → opaque; neutral / open-preference → semi-transparent. */
export function impactDiscOpacity(
  impact: number,
  maxPositive: number,
  maxNegative: number,
): number {
  const n = Math.abs(impactNormalized(impact, maxPositive, maxNegative));
  return 0.32 + 0.68 * n;
}

/**
 * Diverging color for cube surfaces.
 * impact < 0  => blue (beneficial to be open)
 * impact = 0  => white (neutral)
 * impact > 0  => orange (beneficial to be closed)
 */
export function impactColor(
  impact: number,
  maxPositive: number,
  maxNegative: number,
): string {
  const c = impactColorRgb(impact, maxPositive, maxNegative);
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

export function impactColorScaleExtents(cells: { impact: number }[]): {
  maxPositive: number;
  maxNegative: number;
} {
  const positives = cells.map(c => c.impact).filter(v => v > 0).sort((a, b) => a - b);
  const negativesAbs = cells.map(c => c.impact).filter(v => v < 0).map(v => Math.abs(v)).sort((a, b) => a - b);

  if (!positives.length && !negativesAbs.length) {
    return { maxPositive: 0.01, maxNegative: 0.01 };
  }

  const pick = (arr: number[]) => {
    if (!arr.length) return 0.01;
    const idx = Math.min(arr.length - 1, Math.floor(arr.length * 0.85));
    const base = arr[0] * 0.25;
    return Math.max(arr[idx], base, 0.001);
  };

  return {
    maxPositive: pick(positives),
    maxNegative: pick(negativesAbs),
  };
}

export function faceCellImpacts(cells: CellImpactResult[], face: CubeFace = 'dome') {
  const grid: number[][] = Array.from({ length: CELLS_PER_EDGE }, () =>
    Array.from({ length: CELLS_PER_EDGE }, () => 0),
  );
  for (const c of cells) {
    if (c.face !== face) continue;
    grid[c.ix][c.iz] = c.impact;
  }
  return grid;
}

/** Ray-test sun block for a wall cell (exported for sanity checks). */
export function sunBlockForCell(
  sunVector: { x: number; y: number; z: number },
  sensor: SensorPoint,
  cell: SolidCell,
): number {
  return solidSunBlock(sunVector, sensor.x, SENSOR_Y, sensor.z, cell);
}

export { CUBE_FACES, CELLS_PER_EDGE };
