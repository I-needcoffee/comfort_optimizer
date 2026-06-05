/** 10′ patio, hemispherical dome (5′ radius), 2′ patches, 42″ sensor plane (metres). */
export const CUBE_FT = 10;
export const CELL_FT = 2;
/** Used in design-mode 3D only; dome analysis uses a single sensor at ground center. */
export const EVAL_PLANE_IN = 42;

export const FT_TO_M = 0.3048;
export const IN_TO_M = 0.0254;

export const CUBE_M = CUBE_FT * FT_TO_M;
export const DOME_RADIUS_M = CUBE_M / 2;
export const CELL_M = CELL_FT * FT_TO_M;
export const EVAL_PLANE_M = EVAL_PLANE_IN * IN_TO_M;
export const CELLS_PER_EDGE = CUBE_FT / CELL_FT; // legacy grid size (heatmap export)
/** Default icosphere subdivision (upper hemisphere ~half of total). */
export const DOME_ICOSPHERE_SUBDIVISIONS = 3;

/** User-selectable dome refinement (higher = more triangles, slower scoring). */
export const DOME_REFINEMENT_OPTIONS = [
  { subdivisions: 1, label: 'Coarse' },
  { subdivisions: 2, label: 'Standard' },
  { subdivisions: 3, label: 'Fine' },
  { subdivisions: 4, label: 'Ultra' },
] as const;

export type DomeRefinementOption = (typeof DOME_REFINEMENT_OPTIONS)[number];

/** Wind shelter beyond horizontal rim triangles (see solidWindFactor). */
export interface DomeWindShelterParams {
  /** Effective height of upwind screening at patio edge (m). 0 = dome shell only. */
  surroundWallHeightM: number;
  /** Horizontal distance from center sensor to that screen (m). */
  surroundWallDistanceM: number;
  /** Max fractional wind-speed reduction from upper-dome “lid” panels (0–1). */
  lidEffectMax: number;
}

/** ~6 ft effective parapet / neighbor wall at the patio edge (~42 in seated eye height context). */
export const DEFAULT_DOME_WIND_SHELTER: DomeWindShelterParams = {
  surroundWallHeightM: 1.83,
  surroundWallDistanceM: DOME_RADIUS_M,
  lidEffectMax: 0.42,
};

export type CubeFace = 'dome';
export type AnalysisMode = 'wind' | 'both' | 'solar';

export const CUBE_FACES: CubeFace[] = ['dome'];

export const DEFAULT_OCCUPIED = {
  startMonth: 1,
  endMonth: 12,
  startHour: 7,
  endHour: 18,
};
