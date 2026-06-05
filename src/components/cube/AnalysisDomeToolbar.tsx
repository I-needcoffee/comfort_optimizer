import { Settings } from 'lucide-react';
import type { AnalysisMode } from '../../lib/cubeAnalysisConstants';
import { DOME_REFINEMENT_OPTIONS } from '../../lib/cubeAnalysisConstants';
import type { DomePatchSelection } from '../../lib/domePatchGeometry';
import { AnalysisOccupiedSettings } from '../../AnalysisOccupiedSettings';
import type { GlobalFilterState } from '../../lib/globalFilter';

const MODES: { id: AnalysisMode; label: string }[] = [
  { id: 'wind', label: 'Wind' },
  { id: 'both', label: 'Both' },
  { id: 'solar', label: 'Solar' },
];

type Props = {
  locationTitle: string;
  locationSub: string;
  chartFilter: GlobalFilterState;
  onChartFilterChange: (next: GlobalFilterState) => void;
  windScreenFt: number;
  onWindScreenFtChange: (ft: number) => void;
  domeSubdivisions: number;
  onDomeSubdivisionsChange: (n: number) => void;
  domePatchCount: number;
  baselineComfort: number | null;
  mode: AnalysisMode;
  onModeChange: (mode: AnalysisMode) => void;
  showSunPath: boolean;
  onShowSunPathChange: (show: boolean) => void;
  sunPathAvailable: boolean;
  selection: DomePatchSelection | null;
  loading: boolean;
  onDesign: () => void;
};

export function AnalysisDomeToolbar({
  locationTitle,
  locationSub,
  chartFilter,
  onChartFilterChange,
  windScreenFt,
  onWindScreenFtChange,
  domeSubdivisions,
  onDomeSubdivisionsChange,
  domePatchCount,
  baselineComfort,
  mode,
  onModeChange,
  showSunPath,
  onShowSunPathChange,
  sunPathAvailable,
  selection,
  loading,
  onDesign,
}: Props) {
  return (
    <div className="analysis-dome-toolbar floating-panel" role="toolbar" aria-label="Dome analysis controls">
      <div className="analysis-toolbar-row analysis-toolbar-row-nav">
        <div className="analysis-toolbar-cluster">
          <button
            type="button"
            className="analysis-tbar-btn"
            title="Back to map"
            onClick={() => { window.location.href = '/'; }}
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <line x1="19" y1="12" x2="5" y2="12" />
              <polyline points="12 19 5 12 12 5" />
            </svg>
            <span>Map</span>
          </button>
          <button
            id="settings-btn"
            type="button"
            className="analysis-tbar-btn analysis-tbar-btn-icon"
            title="Occupied time"
            aria-label="Occupied time settings"
            aria-haspopup="dialog"
            aria-expanded="false"
          >
            <Settings size={14} aria-hidden />
          </button>
          <AnalysisOccupiedSettings chartFilter={chartFilter} onChartFilterChange={onChartFilterChange} />
        </div>

        <div className="analysis-toolbar-location">
          <div className="analysis-tbar-location-title">{locationTitle}</div>
          <div className="analysis-tbar-location-sub">{locationSub}</div>
        </div>

        <button type="button" className="analysis-tbar-btn analysis-tbar-btn-primary" title="Continue to pergola design" onClick={onDesign}>
          Design →
        </button>
      </div>

      <div className="analysis-toolbar-row analysis-toolbar-row-view">
        <span className="analysis-toolbar-section-label">View</span>
        <div className="analysis-toolbar-cluster">
          <div className="analysis-tbar-segment" role="group" aria-label="Analysis mode">
            {MODES.map(m => (
              <button
                key={m.id}
                type="button"
                className={`analysis-tbar-segment-btn${mode === m.id ? ' is-active' : ''}`}
                aria-pressed={mode === m.id}
                disabled={loading}
                onClick={() => onModeChange(m.id)}
              >
                {m.label}
              </button>
            ))}
          </div>
          <label className="analysis-tbar-chip analysis-tbar-chip-check">
            <input
              type="checkbox"
              checked={showSunPath}
              onChange={e => onShowSunPathChange(e.target.checked)}
              disabled={!sunPathAvailable}
            />
            <span>Sun paths</span>
          </label>
        </div>

        {selection ? (
          <div className="analysis-tbar-chip analysis-tbar-chip-selection" title="Selected panel direction from center sensor">
            <span className="analysis-tbar-chip-strong">{selection.cell.id}</span>
            <span>El {selection.angles.elevationDeg.toFixed(1)}°</span>
            <span>Az {selection.angles.azimuthFromNorthDeg.toFixed(0)}°</span>
          </div>
        ) : (
          <span className="analysis-tbar-hint">Click a dome panel for direction &amp; scores</span>
        )}
      </div>

      <div className="analysis-toolbar-row analysis-toolbar-row-site">
        <span className="analysis-toolbar-section-label">Site</span>
        <div className="analysis-toolbar-cluster">
          <label className="analysis-tbar-field" title="Upwind screening height at patio edge">
            <span className="analysis-tbar-field-label">Wind screen</span>
            <input
              type="number"
              className="analysis-tbar-input"
              min={0}
              max={14}
              step={0.5}
              value={windScreenFt}
              disabled={loading}
              onChange={e => onWindScreenFtChange(Math.max(0, Number(e.target.value) || 0))}
            />
            <span className="analysis-tbar-field-suffix">ft</span>
          </label>
          <label className="analysis-tbar-field" title="Dome triangle density">
            <span className="analysis-tbar-field-label">Grid</span>
            <select
              className="analysis-tbar-select"
              value={domeSubdivisions}
              disabled={loading}
              onChange={e => onDomeSubdivisionsChange(Number(e.target.value))}
            >
              {DOME_REFINEMENT_OPTIONS.map(opt => (
                <option key={opt.subdivisions} value={opt.subdivisions}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="analysis-toolbar-cluster analysis-toolbar-cluster-end">
          {baselineComfort != null && (
            <span className="analysis-tbar-chip analysis-tbar-chip-meta analysis-tbar-chip-accent">
              {baselineComfort.toFixed(0)}% baseline
            </span>
          )}
          <span className="analysis-tbar-chip analysis-tbar-chip-meta">{domePatchCount} panels</span>
        </div>
      </div>
    </div>
  );
}
