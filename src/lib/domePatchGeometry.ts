import SunCalc from 'suncalc';
import * as THREE from 'three';
import type { CellImpactResult } from './cubeAnalysisEngine';
import { DOME_RADIUS_M } from './cubeAnalysisConstants';

export type PatchSensorAngles = {
  elevationDeg: number;
  /** Clockwise from north (−Z), site convention. */
  azimuthFromNorthDeg: number;
};

export type DomePatchSelection = {
  cell: CellImpactResult;
  angles: PatchSensorAngles;
};

/** Elevation + azimuth from ground sensor (origin) to patch centroid. */
export function patchSensorAngles(cell: Pick<CellImpactResult, 'x' | 'y' | 'z'>): PatchSensorAngles {
  const horizontalM = Math.hypot(cell.x, cell.z);
  const verticalRiseM = Math.max(0, cell.y);
  const elevationDeg = (Math.atan2(verticalRiseM, Math.max(horizontalM, 1e-6)) * 180) / Math.PI;

  let azimuthFromNorthDeg = (Math.atan2(cell.x, -cell.z) * 180) / Math.PI;
  if (azimuthFromNorthDeg < 0) azimuthFromNorthDeg += 360;

  return { elevationDeg, azimuthFromNorthDeg };
}

export function domePatchSelection(cell: CellImpactResult): DomePatchSelection {
  return { cell, angles: patchSensorAngles(cell) };
}

/** Match cubeAnalysisEngine / SunCalc site axes. */
export function sunPositionToPoint(altitude: number, azimuth: number, radius: number): THREE.Vector3 {
  return new THREE.Vector3(
    Math.cos(altitude) * Math.sin(-azimuth) * radius,
    Math.sin(altitude) * radius,
    Math.cos(altitude) * Math.cos(-azimuth) * radius,
  );
}

export type DomeSunPathSegment = {
  label: string;
  color: number;
  points: THREE.Vector3[];
  /** Solstice / equinox emphasis (drawn bolder). */
  emphasis?: boolean;
  /** Daily arc vs fixed-clock-hour contour across the year. */
  kind?: 'daily' | 'hourly';
};

function lerpColor(a: number, b: number, t: number): number {
  const ar = (a >> 16) & 255;
  const ag = (a >> 8) & 255;
  const ab = a & 255;
  const br = (b >> 16) & 255;
  const bg = (b >> 8) & 255;
  const bb = b & 255;
  const r = Math.round(ar + (br - ar) * t);
  const g = Math.round(ag + (bg - ag) * t);
  const bl = Math.round(ab + (bb - ab) * t);
  return (r << 16) | (g << 8) | bl;
}

function monthPathColor(month: number): number {
  const t = month / 11;
  return lerpColor(0x3b82f6, 0xf59e0b, t);
}

function sampleDaylightArc(
  lat: number,
  lng: number,
  base: Date,
  stepMin: number,
  radius: number,
): THREE.Vector3[][] {
  const arcs: THREE.Vector3[][] = [];
  let segment: THREE.Vector3[] = [];

  for (let h = 0; h < 24; h++) {
    for (let m = 0; m < 60; m += stepMin) {
      const when = new Date(base);
      when.setHours(h, m, 0, 0);
      const pos = SunCalc.getPosition(when, lat, lng);
      if (pos.altitude > 0.02) {
        segment.push(sunPositionToPoint(pos.altitude, pos.azimuth, radius));
      } else if (segment.length > 1) {
        arcs.push(segment);
        segment = [];
      }
    }
  }
  if (segment.length > 1) arcs.push(segment);
  return arcs;
}

/** Fixed clock-hour contours: sun position at hour H on each day of the year. */
function sampleHourlyContours(
  lat: number,
  lng: number,
  year: number,
  radius: number,
  hours: number[],
  dayStep = 2,
): DomeSunPathSegment[] {
  const out: DomeSunPathSegment[] = [];
  const start = new Date(year, 0, 1);

  for (const hour of hours) {
    let segment: THREE.Vector3[] = [];

    for (let day = 0; day < 365; day += dayStep) {
      const when = new Date(start);
      when.setDate(start.getDate() + day);
      when.setHours(hour, 0, 0, 0);
      const pos = SunCalc.getPosition(when, lat, lng);
      if (pos.altitude > 0.02) {
        segment.push(sunPositionToPoint(pos.altitude, pos.azimuth, radius));
      } else if (segment.length > 1) {
        out.push({
          label: `${hour}:00`,
          color: 0x475569,
          points: segment,
          kind: 'hourly',
        });
        segment = [];
      }
    }
    if (segment.length > 1) {
      out.push({
        label: `${hour}:00`,
        color: 0x475569,
        points: segment,
        kind: 'hourly',
      });
    }
  }

  return out;
}

/**
 * Sun-path overlay: monthly daily arcs, solstice/equinox emphasis, and hourly year contours.
 */
export function buildDetailedDomeSunPathSegments(
  lat: number,
  lng: number,
  year: number,
  radius = DOME_RADIUS_M * 1.025,
): DomeSunPathSegment[] {
  const monthLabels = [
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
  ];
  const out: DomeSunPathSegment[] = [];

  for (let month = 0; month < 12; month++) {
    const base = new Date(year, month, 21);
    const arcs = sampleDaylightArc(lat, lng, base, 4, radius);
    for (const points of arcs) {
      out.push({
        label: monthLabels[month]!,
        color: monthPathColor(month),
        points,
        emphasis: false,
        kind: 'daily',
      });
    }
  }

  const keyDates = [
    { label: 'Summer solstice', month: 5, day: 21, color: 0xf59e0b },
    { label: 'Equinox', month: 2, day: 21, color: 0x64748b },
    { label: 'Winter solstice', month: 11, day: 21, color: 0x3b82f6 },
  ];

  for (const kd of keyDates) {
    const base = new Date(year, kd.month, kd.day);
    const arcs = sampleDaylightArc(lat, lng, base, 2, radius * 1.012);
    for (const points of arcs) {
      out.push({
        label: kd.label,
        color: kd.color,
        points,
        emphasis: true,
        kind: 'daily',
      });
    }
  }

  out.push(
    ...sampleHourlyContours(
      lat,
      lng,
      year,
      radius * 1.008,
      [6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18],
    ),
  );

  return out;
}

/** @deprecated Use buildDetailedDomeSunPathSegments */
export function buildDomeSunPathSegments(
  lat: number,
  lng: number,
  year: number,
  radius = DOME_RADIUS_M * 1.025,
): DomeSunPathSegment[] {
  return buildDetailedDomeSunPathSegments(lat, lng, year, radius);
}
