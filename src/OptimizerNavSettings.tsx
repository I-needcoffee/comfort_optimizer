import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import Slider from 'rc-slider';
import 'rc-slider/assets/index.css';
import { Calendar, Clock, X } from 'lucide-react';
import type { UnitSystem } from './chartTypes';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const COMFORT_OCCUPIED_EVENT = 'comfort-occupied-time-update';

type OccupiedTime = {
  startMonth: number;
  endMonth: number;
  startHour: number;
  endHour: number;
};

type ComfortBridge = {
  getOccupiedTime?: () => OccupiedTime;
  applyOccupiedTime?: (o: OccupiedTime) => void;
  getUnitSystem?: () => UnitSystem;
  setUnitSystem?: (u: UnitSystem) => void;
  getStructure?: () => { opacity: number; hidden: boolean };
  applyStructure?: (s: { opacity: number; hidden: boolean }) => void;
};

const SEASON_PRESETS: { label: string; startMonth: number; endMonth: number }[] = [
  { label: 'Winter', startMonth: 12, endMonth: 2 },
  { label: 'Spring', startMonth: 3, endMonth: 5 },
  { label: 'Summer', startMonth: 6, endMonth: 8 },
  { label: 'Fall', startMonth: 9, endMonth: 11 },
];

const TIME_PRESETS: { label: string; startHour: number; endHour: number }[] = [
  { label: '24 hr', startHour: 0, endHour: 23 },
  { label: '7am–6pm', startHour: 7, endHour: 18 },
  { label: 'Morning', startHour: 7, endHour: 10 },
  { label: 'Midday', startHour: 11, endHour: 14 },
  { label: 'Evening', startHour: 15, endHour: 18 },
];

function getBridge(): ComfortBridge | undefined {
  return (window as Window & { comfortOptimizer?: ComfortBridge }).comfortOptimizer;
}

const SLIDER_HANDLE = {
  borderColor: '#525252',
  backgroundColor: 'white',
  opacity: 1,
  boxShadow: '0 1px 3px rgba(0,0,0,0.12)',
  width: 14,
  height: 14,
  marginTop: -5,
};

function presetIsActive(occupied: OccupiedTime, preset: { startMonth?: number; endMonth?: number; startHour?: number; endHour?: number }) {
  if (preset.startMonth != null && occupied.startMonth !== preset.startMonth) return false;
  if (preset.endMonth != null && occupied.endMonth !== preset.endMonth) return false;
  if (preset.startHour != null && occupied.startHour !== preset.startHour) return false;
  if (preset.endHour != null && occupied.endHour !== preset.endHour) return false;
  return true;
}

/** Settings popover only — trigger is `#settings-btn` in optimizer.html nav. */
export function OptimizerNavSettings() {
  const [open, setOpen] = useState(false);
  const [occupied, setOccupied] = useState<OccupiedTime>({
    startMonth: 1,
    endMonth: 12,
    startHour: 7,
    endHour: 18,
  });
  const [unitSystem, setUnitLocal] = useState<UnitSystem>('imperial');
  const [structureOpacity, setStructureOpacity] = useState(100);
  const [structureHidden, setStructureHidden] = useState(false);
  const [popoverPos, setPopoverPos] = useState({ top: 52, left: 12 });

  const syncFromBridge = useCallback(() => {
    const b = getBridge();
    if (b?.getOccupiedTime) setOccupied(b.getOccupiedTime());
    if (b?.getUnitSystem) setUnitLocal(b.getUnitSystem());
    if (b?.getStructure) {
      const s = b.getStructure();
      setStructureOpacity(Math.round(s.opacity * 100));
      setStructureHidden(s.hidden);
    }
  }, []);

  useEffect(() => {
    const btn = document.getElementById('settings-btn');
    if (!btn) return;
    const onClick = (e: Event) => {
      e.stopPropagation();
      syncFromBridge();
      setOpen(v => !v);
    };
    btn.addEventListener('click', onClick);
    return () => btn.removeEventListener('click', onClick);
  }, [syncFromBridge]);

  useEffect(() => {
    const btn = document.getElementById('settings-btn');
    if (btn) btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const dock = document.getElementById('optimizer-dock');
    if (!dock) return;
    const updatePos = () => {
      const r = dock.getBoundingClientRect();
      setPopoverPos({ top: Math.round(r.bottom + 8), left: Math.round(r.left) });
    };
    updatePos();
    window.addEventListener('resize', updatePos);
    return () => window.removeEventListener('resize', updatePos);
  }, [open]);

  const publishOccupied = (next: OccupiedTime) => {
    setOccupied(next);
    getBridge()?.applyOccupiedTime?.(next);
    window.dispatchEvent(new CustomEvent(COMFORT_OCCUPIED_EVENT, { detail: next }));
  };

  const publishUnit = (next: UnitSystem) => {
    setUnitLocal(next);
    getBridge()?.setUnitSystem?.(next);
  };

  const publishStructure = (opacityPct: number, hidden: boolean) => {
    setStructureOpacity(opacityPct);
    setStructureHidden(hidden);
    getBridge()?.applyStructure?.({ opacity: opacityPct / 100, hidden });
  };

  if (!open) return null;

  return createPortal(
    <>
      <button
        type="button"
        className="settings-backdrop"
        aria-label="Close settings"
        onClick={() => setOpen(false)}
      />
      <div
        className="settings-popover settings-popover-fixed"
        role="dialog"
        aria-label="Optimizer settings"
        style={{ top: popoverPos.top, left: popoverPos.left }}
        onPointerDown={e => e.stopPropagation()}
        onClick={e => e.stopPropagation()}
      >
        <div className="settings-popover-header">
          <span className="settings-popover-title">Settings</span>
          <button type="button" className="settings-popover-close" onClick={() => setOpen(false)} aria-label="Close">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="settings-popover-body">
          <section className="settings-section">
            <div className="settings-section-head">
              <Calendar className="h-4 w-4 shrink-0" aria-hidden />
              <span>Occupied months</span>
              <span className="settings-badge">
                {occupied.startMonth <= occupied.endMonth
                  ? `${MONTHS[occupied.startMonth - 1]} – ${MONTHS[occupied.endMonth - 1]}`
                  : `${MONTHS[occupied.startMonth - 1]} – ${MONTHS[occupied.endMonth - 1]} (wrap)`}
              </span>
            </div>
            <div className="settings-preset-row">
              {SEASON_PRESETS.map(p => (
                <button
                  key={p.label}
                  type="button"
                  className={`settings-preset${presetIsActive(occupied, p) ? ' is-active' : ''}`}
                  onClick={() => publishOccupied({ ...occupied, startMonth: p.startMonth, endMonth: p.endMonth })}
                >
                  {p.label}
                </button>
              ))}
            </div>
            <div className="settings-slider-wrap">
              <Slider
                range
                min={1}
                max={12}
                value={[occupied.startMonth, occupied.endMonth]}
                onChange={val => {
                  if (Array.isArray(val)) {
                    publishOccupied({ ...occupied, startMonth: val[0], endMonth: val[1] });
                  }
                }}
                trackStyle={[{ backgroundColor: '#525252', height: 4 }]}
                handleStyle={[SLIDER_HANDLE, SLIDER_HANDLE]}
                railStyle={{ backgroundColor: '#f3f4f6', height: 4 }}
              />
            </div>
          </section>

          <section className="settings-section">
            <div className="settings-section-head">
              <Clock className="h-4 w-4 shrink-0" aria-hidden />
              <span>Occupied hours</span>
              <span className="settings-badge">
                {occupied.startHour.toString().padStart(2, '0')}:00 –{' '}
                {occupied.endHour.toString().padStart(2, '0')}:59
              </span>
            </div>
            <div className="settings-preset-row">
              {TIME_PRESETS.map(p => (
                <button
                  key={p.label}
                  type="button"
                  className={`settings-preset${presetIsActive(occupied, p) ? ' is-active' : ''}`}
                  onClick={() => publishOccupied({ ...occupied, startHour: p.startHour, endHour: p.endHour })}
                >
                  {p.label}
                </button>
              ))}
            </div>
            <div className="settings-slider-wrap">
              <Slider
                range
                min={0}
                max={23}
                value={[occupied.startHour, occupied.endHour]}
                onChange={val => {
                  if (Array.isArray(val)) {
                    publishOccupied({ ...occupied, startHour: val[0], endHour: val[1] });
                  }
                }}
                trackStyle={[{ backgroundColor: '#525252', height: 4 }]}
                handleStyle={[SLIDER_HANDLE, SLIDER_HANDLE]}
                railStyle={{ backgroundColor: '#f3f4f6', height: 4 }}
              />
            </div>
          </section>

          <section className="settings-section">
            <div className="settings-section-head">
              <span>Units</span>
            </div>
            <div className="unit-toggle-row">
              <button
                type="button"
                className={`unit-pill${unitSystem === 'metric' ? ' is-active' : ''}`}
                onClick={() => publishUnit('metric')}
              >
                Metric (°C, m)
              </button>
              <button
                type="button"
                className={`unit-pill${unitSystem === 'imperial' ? ' is-active' : ''}`}
                onClick={() => publishUnit('imperial')}
              >
                Imperial (°F, ft)
              </button>
            </div>
          </section>

          <section className="settings-section">
            <div className="settings-section-head">
              <span>Structure (posts &amp; deck)</span>
            </div>
            <label className="settings-range-label">
              <span>Opacity</span>
              <span>{structureHidden ? 'Hidden' : `${structureOpacity}%`}</span>
            </label>
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={structureOpacity}
              disabled={structureHidden}
              className="settings-structure-range"
              onChange={e => publishStructure(parseInt(e.target.value, 10), false)}
            />
            <button
              type="button"
              className={`settings-preset w-full${structureHidden ? ' is-active' : ''}`}
              onClick={() => publishStructure(structureOpacity, !structureHidden)}
            >
              {structureHidden ? 'Show structure' : 'Hide structure'}
            </button>
          </section>
        </div>
      </div>
    </>,
    document.body,
  );
}
