import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import Slider from 'rc-slider';
import 'rc-slider/assets/index.css';
import { Calendar, Clock, X } from 'lucide-react';
import type { GlobalFilterState } from './lib/globalFilter';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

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

const SLIDER_HANDLE = {
  borderColor: '#525252',
  backgroundColor: 'white',
  opacity: 1,
  boxShadow: '0 1px 3px rgba(0,0,0,0.12)',
  width: 14,
  height: 14,
  marginTop: -5,
};

function presetIsActive(
  occupied: Pick<GlobalFilterState, 'startMonth' | 'endMonth' | 'startHour' | 'endHour'>,
  preset: { startMonth?: number; endMonth?: number; startHour?: number; endHour?: number },
) {
  if (preset.startMonth != null && occupied.startMonth !== preset.startMonth) return false;
  if (preset.endMonth != null && occupied.endMonth !== preset.endMonth) return false;
  if (preset.startHour != null && occupied.startHour !== preset.startHour) return false;
  if (preset.endHour != null && occupied.endHour !== preset.endHour) return false;
  return true;
}

type Props = {
  chartFilter: GlobalFilterState;
  onChartFilterChange: (next: GlobalFilterState) => void;
};

/** Occupied season/hour settings for the analysis screen (no app.js bridge). */
export function AnalysisOccupiedSettings({ chartFilter, onChartFilterChange }: Props) {
  const [open, setOpen] = useState(false);
  const [popoverPos, setPopoverPos] = useState({ top: 52, left: 12 });

  useEffect(() => {
    const btn = document.getElementById('settings-btn');
    if (!btn) return;
    const onClick = (e: Event) => {
      e.stopPropagation();
      setOpen(v => !v);
    };
    btn.addEventListener('click', onClick);
    return () => btn.removeEventListener('click', onClick);
  }, []);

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

  const publishOccupied = useCallback(
    (patch: Partial<GlobalFilterState>) => {
      onChartFilterChange({ ...chartFilter, ...patch });
    },
    [chartFilter, onChartFilterChange],
  );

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
        aria-label="Analysis settings"
        style={{ top: popoverPos.top, left: popoverPos.left }}
        onPointerDown={e => e.stopPropagation()}
        onClick={e => e.stopPropagation()}
      >
        <div className="settings-popover-header">
          <span className="settings-popover-title">Occupied time</span>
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
                {chartFilter.startMonth <= chartFilter.endMonth
                  ? `${MONTHS[chartFilter.startMonth - 1]} – ${MONTHS[chartFilter.endMonth - 1]}`
                  : `${MONTHS[chartFilter.startMonth - 1]} – ${MONTHS[chartFilter.endMonth - 1]} (wrap)`}
              </span>
            </div>
            <div className="settings-preset-row">
              {SEASON_PRESETS.map(p => (
                <button
                  key={p.label}
                  type="button"
                  className={`settings-preset${presetIsActive(chartFilter, p) ? ' is-active' : ''}`}
                  onClick={() => publishOccupied({ startMonth: p.startMonth, endMonth: p.endMonth })}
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
                value={[chartFilter.startMonth, chartFilter.endMonth]}
                onChange={val => {
                  if (Array.isArray(val)) {
                    publishOccupied({ startMonth: val[0], endMonth: val[1] });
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
                {chartFilter.startHour.toString().padStart(2, '0')}:00 –{' '}
                {chartFilter.endHour.toString().padStart(2, '0')}:59
              </span>
            </div>
            <div className="settings-preset-row">
              {TIME_PRESETS.map(p => (
                <button
                  key={p.label}
                  type="button"
                  className={`settings-preset${presetIsActive(chartFilter, p) ? ' is-active' : ''}`}
                  onClick={() => publishOccupied({ startHour: p.startHour, endHour: p.endHour })}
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
                value={[chartFilter.startHour, chartFilter.endHour]}
                onChange={val => {
                  if (Array.isArray(val)) {
                    publishOccupied({ startHour: val[0], endHour: val[1] });
                  }
                }}
                trackStyle={[{ backgroundColor: '#525252', height: 4 }]}
                handleStyle={[SLIDER_HANDLE, SLIDER_HANDLE]}
                railStyle={{ backgroundColor: '#f3f4f6', height: 4 }}
              />
            </div>
          </section>
        </div>
      </div>
    </>,
    document.body,
  );
}

export function formatOccupiedLabel(f: GlobalFilterState): string {
  const hourLabel = (h: number) => {
    if (h === 0) return '12am';
    if (h === 12) return '12pm';
    return h < 12 ? `${h}am` : `${h - 12}pm`;
  };
  const hours =
    f.startHour === 0 && f.endHour === 23
      ? '24 hr'
      : `${hourLabel(f.startHour)}–${hourLabel(f.endHour)}`;
  const months =
    f.startMonth === 1 && f.endMonth === 12
      ? 'Year-round'
      : f.startMonth <= f.endMonth
        ? `${MONTHS[f.startMonth - 1]}–${MONTHS[f.endMonth - 1]}`
        : `${MONTHS[f.startMonth - 1]}–${MONTHS[f.endMonth - 1]} wrap`;
  return `${months} · ${hours}`;
}
