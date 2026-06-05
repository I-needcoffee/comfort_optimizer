import { useCallback, useState } from 'react';
import { MapSelector } from './components/MapSelector';
import { SiteFooter } from './components/SiteFooter';
import { WeatherSourceSetup, buildWindConfigFromSetup } from './components/WeatherSourceSetup';
import { WindStationPickerModal } from './components/WindStationPickerModal';
import { IemWindSetupModal } from './components/IemWindSetupModal';
import type { ParsedEPW } from './lib/epwParser';
import type { WeatherMapSelection } from './lib/weatherMapSelection';
import { writeWeatherBundle, type WindSourceKind } from './lib/weatherBundle';
import { resolveAnalysisWeather } from './lib/resolveAnalysisWeather';
import { useWindIemGlobalPrefs } from './lib/iem/globalWindIemPrefsStore';
import type { IemWindStationSelection } from './lib/iem/windStationTypes';

export type { UnitSystem } from './chartTypes';

export { WEATHER_STORAGE_KEY } from './lib/weatherBundle';

export default function App() {
  const [mapLibraryMode, setMapLibraryMode] = useState<'historical' | 'future'>('historical');
  const [showOneBuildingMapPins, setShowOneBuildingMapPins] = useState(false);
  const [mapSelection, setMapSelection] = useState<WeatherMapSelection | null>(null);

  const [windKind, setWindKind] = useState<WindSourceKind>('solar');
  const [alternateWindLabel, setAlternateWindLabel] = useState<string | null>(null);
  const [continuing, setContinuing] = useState(false);
  const [continueError, setContinueError] = useState<string | null>(null);

  const windIem = useWindIemGlobalPrefs();
  const [iemStation, setIemStation] = useState<IemWindStationSelection | null>(null);
  const [iemYearStart, setIemYearStart] = useState(windIem.iemYearStart);
  const [iemYearEnd, setIemYearEnd] = useState(windIem.iemYearEnd);
  const [stationPickerOpen, setStationPickerOpen] = useState(false);
  const [yearModalOpen, setYearModalOpen] = useState(false);

  const handleWeatherSelect = useCallback((selection: WeatherMapSelection) => {
    setMapSelection(selection);
    setWindKind('solar');
    setAlternateWindLabel(null);
    setIemStation(null);
    setContinueError(null);
    setIemYearStart(windIem.iemYearStart);
    setIemYearEnd(windIem.iemYearEnd);
  }, [windIem.iemYearStart, windIem.iemYearEnd]);

  const handleContinue = useCallback(async () => {
    if (!mapSelection) return;
    setContinuing(true);
    setContinueError(null);
    try {
      let alternateEpw: ParsedEPW | null = null;
      if (windKind === 'epw' && alternateWindLabel) {
        const alt = mapSelection.alternates.find(a => a.label === alternateWindLabel);
        if (!alt) throw new Error('Select a wind weather file.');
        alternateEpw = await alt.load();
      }

      const wind = buildWindConfigFromSetup(
        windKind,
        alternateWindLabel,
        alternateEpw,
        iemStation,
        iemYearStart,
        iemYearEnd,
      );

      const bundle = { solar: mapSelection.solar, wind };

      if (wind.kind === 'iem') {
        const resolved = await resolveAnalysisWeather(bundle);
        if (resolved.windNote && !resolved.windActive) {
          setContinueError(resolved.windNote);
          setContinuing(false);
          return;
        }
      }

      await writeWeatherBundle(bundle);
      window.location.href = '/analysis.html';
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (/quota|storage/i.test(msg)) {
        setContinueError('Weather file is too large for browser storage. Try a smaller file or reload and retry.');
      } else {
        setContinueError(msg || 'Could not save weather data.');
      }
      setContinuing(false);
    }
  }, [mapSelection, windKind, alternateWindLabel, iemStation, iemYearStart, iemYearEnd]);

  return (
    <div
      className="relative flex h-dvh w-full flex-col overflow-hidden font-sans"
      style={{ backgroundColor: '#fcfbf8' }}
    >
      <div className="relative z-0 min-h-0 flex-1">
        <MapSelector
          onWeatherSelect={handleWeatherSelect}
          onSelect={() => {}}
          mapLibraryMode={mapLibraryMode}
          onMapLibraryModeChange={setMapLibraryMode}
          showOneBuildingPins={showOneBuildingMapPins}
          onShowOneBuildingPinsChange={setShowOneBuildingMapPins}
        />
      </div>

      {mapSelection ? (
        <WeatherSourceSetup
          selection={mapSelection}
          windKind={windKind}
          onWindKindChange={k => {
            setWindKind(k);
            setContinueError(null);
            if (k === 'iem' && !iemStation) setStationPickerOpen(true);
          }}
          alternateWindLabel={alternateWindLabel}
          onAlternateWindLabelChange={setAlternateWindLabel}
          iemStation={iemStation}
          iemYearStart={iemYearStart}
          iemYearEnd={iemYearEnd}
          onPickIemStation={() => setStationPickerOpen(true)}
          onConfigureIemYears={() => setYearModalOpen(true)}
          onContinue={() => void handleContinue()}
          onCancel={() => setMapSelection(null)}
          continuing={continuing}
          continueError={continueError}
        />
      ) : null}

      {stationPickerOpen && mapSelection ? (
        <WindStationPickerModal
          open
          metadata={mapSelection.solar.metadata}
          initialSelection={iemStation}
          onApply={sel => {
            setIemStation(sel);
            setStationPickerOpen(false);
            setYearModalOpen(true);
          }}
          onCancel={() => setStationPickerOpen(false)}
        />
      ) : null}

      {yearModalOpen ? (
        <IemWindSetupModal
          open
          theme="light"
          initialStart={iemYearStart}
          initialEnd={iemYearEnd}
          onApply={(s, e) => {
            setIemYearStart(s);
            setIemYearEnd(e);
            setYearModalOpen(false);
          }}
          onCancel={() => setYearModalOpen(false)}
        />
      ) : null}

      <div className="relative z-[5000] w-full shrink-0 border-t border-gray-200/80 bg-[#fcfbf8] px-2 py-2 sm:px-3">
        <SiteFooter
          theme="light"
          exportMode={false}
          windFooter={null}
          iemWindDatasetActive={windKind === 'iem' && !!iemStation}
          oneBuildingMapPins={{
            visible: showOneBuildingMapPins,
            onVisibleChange: setShowOneBuildingMapPins,
          }}
        />
      </div>
    </div>
  );
}
