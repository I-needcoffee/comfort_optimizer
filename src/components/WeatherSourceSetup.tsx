import type { ReactNode } from 'react';
import { ArrowRight, Loader2, Wind, Sun, X } from 'lucide-react';
import type { ParsedEPW } from '../lib/epwParser';
import {
  capabilitiesForFileLabel,
  capabilityChips,
  IEM_WIND_ONLY,
} from '../lib/epwFileCapabilities';
import type { WeatherMapSelection } from '../lib/weatherMapSelection';
import type { WindSourceKind, WindSourceConfig } from '../lib/weatherBundle';
import type { IemWindStationSelection } from '../lib/iem/windStationTypes';
import { stationKindLabel } from '../lib/iem/windStationTypes';

function CapabilityPills({ chips, accent }: { chips: string[]; accent?: 'blue' | 'green' | 'gray' }) {
  const bg =
    accent === 'blue' ? 'bg-blue-50 text-blue-800 border-blue-200' :
    accent === 'green' ? 'bg-emerald-50 text-emerald-800 border-emerald-200' :
    'bg-gray-50 text-gray-700 border-gray-200';
  return (
    <div className="flex flex-wrap gap-1">
      {chips.map(c => (
        <span key={c} className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${bg}`}>
          {c}
        </span>
      ))}
    </div>
  );
}

function SourceCard({
  title,
  icon,
  fileLabel,
  siteLine,
  description,
  chips,
  accent,
}: {
  title: string;
  icon: ReactNode;
  fileLabel: string;
  siteLine: string;
  description: string;
  chips: string[];
  accent?: 'blue' | 'green' | 'gray';
}) {
  return (
    <div className="rounded-2xl border border-gray-200 bg-white p-3 shadow-sm">
      <div className="mb-2 flex items-center gap-2">
        {icon}
        <span className="text-xs font-bold uppercase tracking-wide text-gray-500">{title}</span>
      </div>
      <p className="text-sm font-semibold text-gray-900">{fileLabel}</p>
      <p className="mt-0.5 text-[11px] text-gray-500">{siteLine}</p>
      <p className="mt-2 text-[11px] leading-relaxed text-gray-600">{description}</p>
      <div className="mt-2">
        <CapabilityPills chips={chips} accent={accent} />
      </div>
    </div>
  );
}

export function WeatherSourceSetup({
  selection,
  windKind,
  onWindKindChange,
  alternateWindLabel,
  onAlternateWindLabelChange,
  iemStation,
  iemYearStart,
  iemYearEnd,
  onPickIemStation,
  onConfigureIemYears,
  onContinue,
  onCancel,
  continuing,
  continueError,
}: {
  selection: WeatherMapSelection;
  windKind: WindSourceKind;
  onWindKindChange: (k: WindSourceKind) => void;
  alternateWindLabel: string | null;
  onAlternateWindLabelChange: (label: string | null) => void;
  iemStation: IemWindStationSelection | null;
  iemYearStart: number;
  iemYearEnd: number;
  onPickIemStation: () => void;
  onConfigureIemYears: () => void;
  onContinue: () => void;
  onCancel: () => void;
  continuing: boolean;
  continueError: string | null;
}) {
  const { solar, siteName, alternates } = selection;
  const solarLabel = solar.sourceFileLabel ?? 'EPW';
  const solarCaps = capabilitiesForFileLabel(solarLabel);
  const solarChips = capabilityChips(solar);
  const meta = solar.metadata;
  const siteLine = `${siteName} · ${meta.city}${meta.state ? `, ${meta.state}` : ''}`;

  const windFileLabel =
    windKind === 'solar' ? `Same as solar (${solarLabel})` :
    windKind === 'epw' ? (alternateWindLabel ?? 'Other file') :
    iemStation ? `${stationKindLabel(iemStation.kind)} ${iemStation.stationId}` : 'IEM mesonet (pick station)';

  const windDescription =
    windKind === 'solar' ? 'Wind speed and direction from the solar weather file.' :
    windKind === 'epw' ? 'Wind fields from a different file at this site; solar and temperature stay on the solar file.' :
    IEM_WIND_ONLY.description;

  const windChips =
    windKind === 'iem' ? IEM_WIND_ONLY.includes :
    windKind === 'epw' && alternateWindLabel ?
      capabilityChips({ ...solar, sourceFileLabel: alternateWindLabel } as ParsedEPW) :
    solarChips.filter(c => c === 'Wind' || c === 'Temp');

  const canContinue =
    !continuing &&
    (windKind !== 'iem' || !!iemStation) &&
    (windKind !== 'epw' || !!alternateWindLabel);

  const segBtn = (active: boolean) =>
    `rounded-full px-3 py-1.5 text-xs font-semibold transition-colors ${
      active ? 'bg-gray-900 text-white' : 'text-gray-600 hover:bg-gray-100'
    }`;

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-0 z-[3000] flex justify-center p-3 sm:p-4">
      <div
        className="pointer-events-auto w-full max-w-2xl rounded-3xl border border-gray-200 bg-[#fcfbf8]/95 p-4 shadow-hard-xl backdrop-blur-md sm:p-5"
        role="dialog"
        aria-labelledby="weather-source-setup-title"
      >
        <div className="mb-3 flex items-start justify-between gap-3">
          <div>
            <h2 id="weather-source-setup-title" className="text-base font-semibold text-gray-900">
              Configure weather sources
            </h2>
            <p className="mt-1 text-xs text-gray-600">
              Choose solar data for shading analysis and wind data for helpful/harmful calculations.
            </p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-gray-500 hover:bg-gray-100"
            aria-label="Back to map"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <SourceCard
            title="Solar source"
            icon={<Sun className="h-4 w-4 text-amber-500" aria-hidden />}
            fileLabel={solarLabel}
            siteLine={siteLine}
            description={solarCaps.description}
            chips={solarChips}
            accent="blue"
          />
          <div className="rounded-2xl border border-gray-200 bg-white p-3 shadow-sm">
            <div className="mb-2 flex items-center gap-2">
              <Wind className="h-4 w-4 text-sky-600" aria-hidden />
              <span className="text-xs font-bold uppercase tracking-wide text-gray-500">Wind source</span>
            </div>
            <div className="mb-3 inline-flex rounded-full border border-gray-200 bg-gray-50 p-0.5" role="group" aria-label="Wind data source">
              <button type="button" className={segBtn(windKind === 'solar')} onClick={() => onWindKindChange('solar')}>
                Same file
              </button>
              {alternates.length > 0 ? (
                <button type="button" className={segBtn(windKind === 'epw')} onClick={() => onWindKindChange('epw')}>
                  Other file
                </button>
              ) : null}
              <button type="button" className={segBtn(windKind === 'iem')} onClick={() => onWindKindChange('iem')}>
                IEM station
              </button>
            </div>
            {windKind === 'epw' && alternates.length > 0 ? (
              <select
                className="mb-2 w-full rounded-full border border-gray-200 bg-white px-3 py-2 text-xs font-semibold text-gray-800"
                value={alternateWindLabel ?? ''}
                onChange={e => onAlternateWindLabelChange(e.target.value || null)}
                aria-label="Wind weather file at this site"
              >
                <option value="">Select file…</option>
                {alternates.map(a => (
                  <option key={a.label} value={a.label}>{a.label}</option>
                ))}
              </select>
            ) : null}
            {windKind === 'iem' ? (
              <p className="mb-2 text-[10px] leading-snug text-gray-500">
                ASOS/RWIS mesonet records wind only — not solar or full EPW fields. Solar shading and sun path always use the TMY file above.
              </p>
            ) : null}
            {windKind === 'iem' ? (
              <div className="mb-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={onPickIemStation}
                  className="rounded-full border border-gray-200 bg-white px-3 py-1.5 text-xs font-semibold text-gray-800 hover:bg-gray-50"
                >
                  {iemStation ? 'Change station' : 'Pick station…'}
                </button>
                {iemStation ? (
                  <button
                    type="button"
                    onClick={onConfigureIemYears}
                    className="rounded-full border border-gray-200 bg-white px-3 py-1.5 text-xs font-semibold tabular-nums text-gray-600 hover:bg-gray-50"
                  >
                    {iemYearStart === iemYearEnd ? iemYearStart : `${iemYearStart}–${iemYearEnd}`}
                  </button>
                ) : null}
              </div>
            ) : null}
            <p className="text-sm font-semibold text-gray-900">{windFileLabel}</p>
            <p className="mt-2 text-[11px] leading-relaxed text-gray-600">{windDescription}</p>
            <div className="mt-2">
              <CapabilityPills chips={windChips} accent={windKind === 'iem' ? 'green' : 'gray'} />
            </div>
          </div>
        </div>

        {continueError ? (
          <p className="mt-3 text-xs text-red-600">{continueError}</p>
        ) : null}

        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-full px-4 py-2 text-xs font-semibold text-gray-600 hover:bg-gray-100"
          >
            Back
          </button>
          <button
            type="button"
            disabled={!canContinue}
            onClick={onContinue}
            className={`inline-flex items-center gap-2 rounded-full px-5 py-2 text-xs font-semibold ${
              canContinue ? 'bg-gray-900 text-white hover:bg-gray-800' : 'cursor-not-allowed bg-gray-200 text-gray-400'
            }`}
          >
            {continuing ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                Loading wind data…
              </>
            ) : (
              <>
                Continue to analysis
                <ArrowRight className="h-3.5 w-3.5" aria-hidden />
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}

export function buildWindConfigFromSetup(
  windKind: WindSourceKind,
  alternateWindLabel: string | null,
  alternateEpw: ParsedEPW | null,
  iemStation: IemWindStationSelection | null,
  iemYearStart: number,
  iemYearEnd: number,
): WindSourceConfig {
  if (windKind === 'epw' && alternateEpw) {
    return { kind: 'epw', epw: alternateEpw, epwLabel: alternateWindLabel ?? undefined };
  }
  if (windKind === 'iem' && iemStation) {
    return {
      kind: 'iem',
      iemStation,
      iemYearStart,
      iemYearEnd,
    };
  }
  return { kind: 'solar' };
}
