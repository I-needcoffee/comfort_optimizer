import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { CircleMarker, MapContainer, TileLayer, useMap } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Loader2, X } from 'lucide-react';
import type { EPWMetadata } from '../lib/epwParser';
import { CARTO_LIGHT_ALL_WATER_HEX } from '../lib/constants';
import {
  findWindMapStation,
  loadWindStationsNearEpw,
  pickDefaultWindStation,
  windMapStationToSelection,
} from '../lib/iem/windStationCatalog';
import {
  stationKindLabel,
  stationMarkerColor,
  windExpectationLabel,
  type IemWindStationSelection,
  type WindMapStation,
} from '../lib/iem/windStationTypes';

function MapInvalidateSize({ ready }: { ready: boolean }) {
  const map = useMap();
  useEffect(() => {
    if (!ready) return;
    const run = () => map.invalidateSize({ animate: false });
    run();
    const raf = requestAnimationFrame(run);
    const t = window.setTimeout(run, 250);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(t);
    };
  }, [map, ready]);
  return null;
}

function MapFitEpwAndStations({
  epwLat,
  epwLng,
  stations,
  ready,
}: {
  epwLat: number;
  epwLng: number;
  stations: WindMapStation[];
  ready: boolean;
}) {
  const map = useMap();
  useEffect(() => {
    if (!ready || stations.length === 0) return;
    map.invalidateSize({ animate: false });
    const pts: L.LatLngExpression[] = [[epwLat, epwLng]];
    for (const s of stations.slice(0, 80)) pts.push([s.lat, s.lng]);
    map.fitBounds(L.latLngBounds(pts).pad(0.14), { maxZoom: 10 });
  }, [map, epwLat, epwLng, stations, ready]);
  return null;
}

function markerFillOpacity(st: WindMapStation): number {
  if (st.windExpectation === 'expected') return 0.92;
  if (st.windExpectation === 'limited') return 0.72;
  return 0.45;
}

export function WindStationPickerModal({
  open,
  theme = 'light',
  metadata,
  initialSelection,
  onApply,
  onCancel,
}: {
  open: boolean;
  theme?: 'light' | 'dark';
  metadata: EPWMetadata;
  initialSelection: IemWindStationSelection | null;
  onApply: (selection: IemWindStationSelection) => void;
  onCancel: () => void;
}) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [epwLat, setEpwLat] = useState(metadata.lat);
  const [epwLng, setEpwLng] = useState(metadata.lng);
  const [stations, setStations] = useState<WindMapStation[]>([]);
  const [rwisNote, setRwisNote] = useState<string | null>(null);
  const [selected, setSelected] = useState<IemWindStationSelection | null>(initialSelection);
  const [userPickedStation, setUserPickedStation] = useState(false);

  useEffect(() => {
    if (!open) return;
    setSelected(initialSelection);
    setUserPickedStation(!!initialSelection?.stationId);
  }, [open, initialSelection]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    loadWindStationsNearEpw(metadata)
      .then(res => {
        if (cancelled) return;
        if (res.kind !== 'ok') {
          setError(res.detail);
          setStations([]);
          setLoading(false);
          return;
        }
        setEpwLat(res.epwLat);
        setEpwLng(res.epwLng);
        setStations(res.stations);
        setRwisNote(res.rwisUnavailableNote);
        setLoading(false);
        const existing = findWindMapStation(res.stations, initialSelection);
        if (existing) {
          setSelected(windMapStationToSelection(existing));
          return;
        }
        const def = pickDefaultWindStation(res.stations);
        if (def) setSelected(windMapStationToSelection(def));
      })
      .catch(e => {
        if (cancelled) return;
        setError(e instanceof Error ? e.message : String(e));
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, metadata, initialSelection]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onCancel]);

  useEffect(() => {
    if (!open) return;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = '';
    };
  }, [open]);

  const selectedStation = useMemo(() => findWindMapStation(stations, selected), [stations, selected]);
  const counts = useMemo(() => {
    let asos = 0;
    let rwis = 0;
    for (const s of stations) {
      if (s.kind === 'asos') asos++;
      else rwis++;
    }
    return { asos, rwis };
  }, [stations]);

  if (!open) return null;

  const shell = theme === 'dark' ? 'border-gray-600 bg-gray-800 text-gray-100' : 'border-gray-200 bg-white text-gray-900';
  const canContinue = userPickedStation && !!selected?.stationId;

  return createPortal(
    <div
      className="fixed inset-0 z-[9000] flex items-center justify-center bg-black/45 p-3 backdrop-blur-[2px] sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="wind-station-picker-title"
      onMouseDown={e => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div className={`relative flex max-h-[min(92vh,820px)] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border shadow-hard-xl ${shell}`}>
        <button
          type="button"
          onClick={onCancel}
          className="absolute right-3 top-3 z-10 inline-flex h-8 w-8 items-center justify-center rounded-full text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-800"
          aria-label="Close"
        >
          <X className="h-4 w-4" />
        </button>
        <div className="shrink-0 p-4 pb-2 pr-12 sm:p-5 sm:pb-3">
          <h2 id="wind-station-picker-title" className="text-base font-semibold leading-snug">
            Choose a mesonet wind station
          </h2>
          <p className="mt-1.5 text-xs leading-relaxed text-gray-600">
            Blue = ASOS (airport METAR), green = RWIS (road weather). Wind is merged onto your solar timeline by UTC hour.
          </p>
        </div>
        <div className="relative min-h-[280px] w-full flex-1 overflow-hidden" style={{ backgroundColor: CARTO_LIGHT_ALL_WATER_HEX }}>
          {loading ? (
            <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/10">
              <Loader2 className="h-8 w-8 animate-spin text-orange-500" aria-hidden />
            </div>
          ) : null}
          {error ? (
            <p className="px-4 py-8 text-center text-sm text-red-600">{error}</p>
          ) : (
            <MapContainer center={[epwLat, epwLng]} zoom={8} className="absolute inset-0 z-0 h-full w-full" scrollWheelZoom style={{ background: CARTO_LIGHT_ALL_WATER_HEX }}>
              <TileLayer attribution='&copy; OpenStreetMap' url="https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png" />
              <MapInvalidateSize ready={!loading && !error} />
              <MapFitEpwAndStations epwLat={epwLat} epwLng={epwLng} stations={stations} ready={!loading && !error && stations.length > 0} />
              <CircleMarker center={[epwLat, epwLng]} radius={9} pathOptions={{ color: '#ffffff', weight: 2, fillColor: '#ea580c', fillOpacity: 1 }} />
              {stations.map(st => {
                const isSel = selected?.stationId === st.stationId && selected?.network === st.network && selected?.kind === st.kind;
                return (
                  <CircleMarker
                    key={`${st.kind}-${st.stationId}`}
                    center={[st.lat, st.lng]}
                    radius={isSel ? 8 : 5}
                    pathOptions={{
                      color: isSel ? '#111827' : '#ffffff',
                      weight: isSel ? 2.5 : 1,
                      fillColor: stationMarkerColor(st.kind),
                      fillOpacity: markerFillOpacity(st),
                    }}
                    eventHandlers={{
                      click: () => {
                        setSelected(windMapStationToSelection(st));
                        setUserPickedStation(true);
                      },
                    }}
                  />
                );
              })}
            </MapContainer>
          )}
        </div>
        <div className="shrink-0 space-y-2 border-t border-gray-100 px-4 py-3 sm:px-5">
          {rwisNote ? <p className="text-[10px] text-amber-800">{rwisNote}</p> : null}
          {selectedStation ? (
            <div className="rounded-lg bg-gray-50 px-3 py-2 text-xs">
              <p className="font-semibold">
                {stationKindLabel(selectedStation.kind)} · {selectedStation.stationId}
                <span className="font-normal text-gray-500"> · {selectedStation.stationName} · {selectedStation.distanceKm.toFixed(1)} km</span>
              </p>
              <p className="mt-0.5 text-gray-600">{windExpectationLabel(selectedStation.windExpectation, selectedStation.kind)}</p>
            </div>
          ) : (
            <p className="text-xs text-gray-500">Select a station on the map.</p>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={onCancel} className="rounded-full px-3 py-1.5 text-xs font-semibold text-gray-600 hover:bg-gray-100">
              Cancel
            </button>
            <button
              type="button"
              disabled={!canContinue}
              onClick={() => {
                if (selected) onApply(selected);
              }}
              className={`rounded-full px-4 py-1.5 text-xs font-semibold ${
                canContinue ? 'bg-gray-900 text-white hover:bg-gray-800' : 'cursor-not-allowed bg-gray-200 text-gray-400'
              }`}
            >
              Next…
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
