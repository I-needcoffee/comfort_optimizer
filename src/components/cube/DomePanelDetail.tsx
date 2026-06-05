import { combineSolidImpacts } from '../../lib/cubeAnalysisEngine';
import type { DomePatchSelection } from '../../lib/domePatchGeometry';

function formatImpact(value: number): { text: string; direction: string } {
  if (Math.abs(value) < 0.005) {
    return { text: '0.00', direction: 'Neutral' };
  }
  const mag = Math.abs(value).toFixed(2);
  if (value > 0) {
    return { text: `+${mag}`, direction: 'Close helps' };
  }
  return { text: `−${mag}`, direction: 'Open helps' };
}

function bothFormula(solar: number, wind: number, combined: number): string {
  const s = solar;
  const w = wind;
  if (Math.abs(s) < 0.005 && Math.abs(w) < 0.005) return 'No measurable effect from either factor.';
  if (Math.abs(s) < 0.005) return `Wind only → ${combined.toFixed(2)}`;
  if (Math.abs(w) < 0.005) return `Solar only → ${combined.toFixed(2)}`;
  if (s * w >= 0) {
    return `(${s.toFixed(2)} + ${w.toFixed(2)}) ÷ 2 = ${combined.toFixed(2)}`;
  }
  const ss = Math.abs(s);
  const ws = Math.abs(w);
  return `(${s.toFixed(2)}×${ss.toFixed(2)} + ${w.toFixed(2)}×${ws.toFixed(2)}) ÷ ${(ss + ws).toFixed(2)} = ${combined.toFixed(2)}`;
}

type Props = {
  selection: DomePatchSelection;
};

export function DomePanelDetail({ selection }: Props) {
  const { cell, angles } = selection;
  const solar = formatImpact(cell.solarImpact);
  const wind = formatImpact(cell.windImpact);
  const combined = combineSolidImpacts(cell.solarImpact, cell.windImpact);
  const both = formatImpact(combined);

  return (
    <div className="analysis-dome-selection floating-panel pointer-events-auto">
      <div className="analysis-dome-selection-title">Panel · {cell.id}</div>

      <dl className="analysis-dome-selection-grid analysis-dome-selection-grid-compact">
        <div>
          <dt>Elevation</dt>
          <dd>{angles.elevationDeg.toFixed(1)}°</dd>
        </div>
        <div>
          <dt>Azimuth (N)</dt>
          <dd>{angles.azimuthFromNorthDeg.toFixed(0)}°</dd>
        </div>
      </dl>

      <p className="analysis-dome-score-intro">
        Scores average how much closing this panel improves UTCI comfort at the center sensor,
        across occupied daylight hours. Positive = closing helps · negative = keeping open helps.
      </p>

      <div className="analysis-dome-impact-block">
        <div className="analysis-dome-impact-row">
          <span className="analysis-dome-impact-label">Solar</span>
          <span className="analysis-dome-impact-value">{solar.text}</span>
          <span className="analysis-dome-impact-direction">{solar.direction}</span>
          <span className="analysis-dome-impact-hint">
            Shade vs sun exposure — blocks solar heat when closing reduces discomfort
          </span>
        </div>
        <div className="analysis-dome-impact-row">
          <span className="analysis-dome-impact-label">Wind</span>
          <span className="analysis-dome-impact-value">{wind.text}</span>
          <span className="analysis-dome-impact-direction">{wind.direction}</span>
          <span className="analysis-dome-impact-hint">
            Shelter vs breeze — slows harmful wind or preserves helpful ventilation
          </span>
        </div>
        <div className="analysis-dome-impact-row analysis-dome-impact-row-combined">
          <span className="analysis-dome-impact-label">Both</span>
          <span className="analysis-dome-impact-value">{both.text}</span>
          <span className="analysis-dome-impact-direction">{both.direction}</span>
          <span className="analysis-dome-impact-hint">{bothFormula(cell.solarImpact, cell.windImpact, combined)}</span>
        </div>
      </div>

      <p className="analysis-dome-legend-note">
        <span className="analysis-dome-legend-swatch analysis-dome-legend-orange" aria-hidden />
        Orange on dome → close helps
        <span className="analysis-dome-legend-sep" aria-hidden>·</span>
        <span className="analysis-dome-legend-swatch analysis-dome-legend-blue" aria-hidden />
        Blue → open helps
      </p>
    </div>
  );
}
