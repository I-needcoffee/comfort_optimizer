import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { get } from 'idb-keyval';
import {
  calcUTCI,
  estimateMeanRadiantTemp,
  classifyUTCI,
  UTCI_HOT_C,
  UTCI_COMFORT_LOW_C,
} from './utci.js';

const WEATHER_STORAGE_KEY = 'comfort-optimizer-weather';
const WEATHER_BUNDLE_KEY = 'comfort-optimizer-weather-bundle';
const COMFORT_OCCUPIED_EVENT = 'comfort-occupied-time-update';

function rowInOccupiedTime(row) {
  const o = state.occupiedTime;
  const monthMatch =
    o.startMonth <= o.endMonth
      ? row.month >= o.startMonth && row.month <= o.endMonth
      : row.month >= o.startMonth || row.month <= o.endMonth;
  return monthMatch && row.hour >= o.startHour && row.hour <= o.endHour;
}

function applyOccupiedTime(occupied) {
  state.occupiedTime = { ...occupied };
  markComfortStale();
  notifyOccupiedTimeUpdate();
}

function notifyOccupiedTimeUpdate() {
  window.dispatchEvent(
    new CustomEvent(COMFORT_OCCUPIED_EVENT, {
      detail: {
        startMonth: state.occupiedTime.startMonth,
        endMonth: state.occupiedTime.endMonth,
        startHour: state.occupiedTime.startHour,
        endHour: state.occupiedTime.endHour,
      },
    }),
  );
}

// ==========================================
// SOLAR COMFORT OPTIMIZER - APPLICATION LOGIC
// ==========================================

// Global App State
const state = {
  weather: null, // Parsed EPW data
  selectedDate: new Date(2026, 5, 21, 12, 0), // Default: June 21, 12:00
  isTimelinePlaying: false,
  timelineInterval: null,
  unitSystem: 'imperial', // default unit system: Imperial
  
  // Pergola design parameters
  pergola: {
    height: 2.6, // m (always stored in meters internally)
    width: 4.0,  // m (always stored in meters internally)
    depth: 4.0,  // m (always stored in meters internally)
    rotation: 0, // degrees offset from North-South axis
  },
  
  // Louver settings (count + rotation + blade width per wall)
  louvers: {
    roof: { count: 16, rotation: 0, width: 0.18 },
    west: { count: 10, rotation: 0, width: 0.15 },
    east: { count: 0, rotation: 0, width: 0.15 },
    north: { count: 0, rotation: 0, width: 0.15 },
    south: { count: 0, rotation: 0, width: 0.15 },
  },

  /** Hours included in comfort score, optimization, and chart “occupied” highlight. */
  occupiedTime: {
    startMonth: 1,
    endMonth: 12,
    startHour: 7,
    endHour: 18,
  },

  /** User can disable slats/fins per surface without losing count/angle settings. */
  louverEnabled: {
    roof: true,
    west: true,
    east: false,
    north: false,
    south: false,
  },

  /** Lock spacing/rotation/width during optimization (per surface). */
  louverFix: {
    roof: { spacing: false, rotation: false, width: false },
    west: { spacing: false, rotation: false, width: false },
    east: { spacing: false, rotation: false, width: false },
    north: { spacing: false, rotation: false, width: false },
    south: { spacing: false, rotation: false, width: false },
  },

  /** Height of analysis plane above deck (m) and sensor grid resolution. */
  analysisPlaneHeight: 0.9,
  analysisGridDensity: 5,

  /** Which surface popup is open, if any. */
  editorWall: null,

  structureOpacity: 1,
  structureHidden: false,

  // Optimization metrics
  comfortScore: 0,
  hotSunBlocked: 0,
  coldSunAdmitted: 0,

  /** Per-sensor results from spatial UTCI analysis (comfortPct, x, z, ix, iz). */
  sensorGrid: [],

  /** UTCI grid results are stale until user runs Calculate UTCI. */
  comfortCalcStale: true,

  showAnalysisPlane: true,
  showSensorLabels: true,

  showShadeImpact: false,
  shadeImpactStale: true,
  /** @type {{ id: string, kind: string, wall?: string, x: number, z: number, span: number, impact: number }[]} */
  shadeImpactGrid: [],
};

let comfortCalcGeneration = 0;
/** @type {{ planeMat: THREE.MeshBasicMaterial | null, heatmapCanvas: HTMLCanvasElement | null, sensorDots: THREE.Mesh[], sensorLabels: THREE.Sprite[] }} */
const sensorVisualNodes = {
  planeMesh: null,
  planeEdges: null,
  planeMat: null,
  heatmapCanvas: null,
  sensorDots: [],
  sensorLabels: [],
};

const shadeImpactVisualNodes = {
  meshes: [],
};

// --- Unit System Helpers & Dynamic Scaling ---
function isCoordsInUSA(lat, lng) {
  const isContinental = (lat >= 24.0 && lat <= 49.5 && lng >= -125.0 && lng <= -66.9);
  const isAlaska = (lat >= 51.0 && lat <= 71.5 && lng >= -178.0 && lng <= -129.0);
  const isHawaii = (lat >= 18.9 && lat <= 22.5 && lng >= -160.5 && lng <= -154.7);
  const isPR = (lat >= 17.9 && lat <= 18.5 && lng >= -67.3 && lng <= -65.2);
  return isContinental || isAlaska || isHawaii || isPR;
}

function toDisplayTemp(celsius) {
  if (celsius === null || Number.isNaN(celsius)) return null;
  return state.unitSystem === 'imperial' ? celsius * 1.8 + 32 : celsius;
}

function formatLength(meters, digits = 2) {
  if (meters === null || Number.isNaN(meters)) return '--';
  if (state.unitSystem === 'imperial') {
    const ft = meters * 3.28084;
    return `${ft.toFixed(digits)} ft`;
  }
  return `${meters.toFixed(digits)} m`;
}

function lengthSliderRange(isBlade) {
  if (state.unitSystem === 'imperial') {
    return isBlade
      ? { min: 0.26, max: 0.98, step: 0.01 }
      : { min: 8.0, max: 20.0, step: 0.5 };
  }
  return isBlade
    ? { min: 0.08, max: 0.30, step: 0.01 }
    : { min: 2.5, max: 6.0, step: 0.1 };
}

function metersFromLengthSlider(val) {
  return state.unitSystem === 'imperial' ? val / 3.28084 : val;
}

function lengthSliderFromMeters(m) {
  return state.unitSystem === 'imperial' ? m * 3.28084 : m;
}

function getSurfaceSpan(wall, pergola = state.pergola) {
  if (wall === 'roof' || wall === 'west' || wall === 'east') return pergola.depth;
  return pergola.width;
}

function spacingFromCount(wall, count, pergola = state.pergola) {
  const span = getSurfaceSpan(wall, pergola);
  if (wall === 'roof') {
    if (count <= 1) return span;
    return span / (count - 1);
  }
  if (count <= 0) return span;
  return span / count;
}

function countFromSpacing(wall, spacingM, pergola = state.pergola) {
  const span = getSurfaceSpan(wall, pergola);
  if (wall === 'roof') {
    if (spacingM <= 0.05) return 25;
    return Math.max(2, Math.min(25, Math.round(span / spacingM) + 1));
  }
  if (spacingM <= 0.05) return 0;
  return Math.max(0, Math.min(20, Math.round(span / spacingM)));
}

function spacingSliderRange() {
  if (state.unitSystem === 'imperial') {
    return { min: 0.4, max: 5.0, step: 0.05 };
  }
  return { min: 0.12, max: 1.5, step: 0.01 };
}

const DECK_HEIGHT = 0.08;
const GIRDER_SIZE = 0.14;

function getRoofPlaneY(pergola = state.pergola) {
  return pergola.height + DECK_HEIGHT + GIRDER_SIZE + 0.0075;
}

function analysisPlaneY() {
  return DECK_HEIGHT + state.analysisPlaneHeight;
}

function heightSliderRange(isRoof) {
  if (state.unitSystem === 'imperial') {
    return isRoof
      ? { min: 6.5, max: 13.0, step: 0.25 }
      : { min: 1.0, max: 8.0, step: 0.25 };
  }
  return isRoof
    ? { min: 2.0, max: 4.0, step: 0.05 }
    : { min: 0.3, max: 2.5, step: 0.05 };
}

function formatRotation(deg) {
  return `${Math.round(deg)}\u00B0`;
}

function formatTemp(celsius, digits = 1) {
  const t = toDisplayTemp(celsius);
  if (t === null) return '--';
  const unit = state.unitSystem === 'imperial' ? '\u00B0F' : '\u00B0C';
  return `${t.toFixed(digits)}${unit}`;
}

function formatUtciThreshold(lowC, highC) {
  if (state.unitSystem === 'imperial') {
    const lo = toDisplayTemp(lowC).toFixed(0);
    const hi = toDisplayTemp(highC).toFixed(0);
    return `${lo}\u2013${hi}\u00B0F`;
  }
  return `${lowC}\u2013${highC}\u00B0C`;
}

function formatWindSpeed(ms) {
  if (ms === null || Number.isNaN(ms)) return '--';
  if (state.unitSystem === 'imperial') return `${(ms * 2.23694).toFixed(1)} mph`;
  return `${ms.toFixed(1)} m/s`;
}

function formatRadiation(whM2) {
  if (whM2 === null || Number.isNaN(whM2)) return '--';
  if (state.unitSystem === 'imperial') return `${Math.round(whM2 * 0.316907)} Btu/ft\u00B2`;
  return `${Math.round(whM2)} Wh/m\u00B2`;
}

function computeHourUTCI(row, solarTrans = 1) {
  const ta = row.dryBulbTemperature;
  if (ta === null || Number.isNaN(ta)) return null;
  const rh = row.relativeHumidity ?? 50;
  const wind = row.windSpeed ?? 0.5;
  const ghi = row.globalHorizontalRadiation ?? 0;
  const tmrt = estimateMeanRadiantTemp(ta, ghi, wind, solarTrans);
  return calcUTCI(ta, tmrt, wind, rh);
}

function updateAnnualHoursBreakdown() {
  if (!state.weather) return;
  let hotHours = 0;
  let comfortHours = 0;
  let coldHours = 0;

  for (const row of state.weather.data) {
    const utci = computeHourUTCI(row, 1);
    if (utci === null || Number.isNaN(utci)) continue;
    const band = classifyUTCI(utci);
    if (band === 'hot') hotHours++;
    else if (band === 'comfort') comfortHours++;
    else coldHours++;
  }

  const hotEl = document.getElementById('hot-hours-count');
  const comEl = document.getElementById('comfort-hours-count');
  const cldEl = document.getElementById('cold-hours-count');
  if (!hotEl || !comEl || !cldEl) return;

  hotEl.innerText = `${hotHours} hrs`;
  comEl.innerText = `${comfortHours} hrs`;
  cldEl.innerText = `${coldHours} hrs`;
}

function setUnitSystem(unitSystem) {
  state.unitSystem = unitSystem;

  updateSlidersFromState();
  updateUnitLabels();

  if (state.weather) {
    updateAnnualHoursBreakdown();
    markComfortStale();
    updateSolarPosition();
  }
}

function updateFootprintSlidersFromState() {
  const wSlider = document.getElementById('pergola-width');
  const dSlider = document.getElementById('pergola-depth');
  const hSlider = document.getElementById('pergola-height');
  const planeSlider = document.getElementById('analysis-plane-height');
  const gridSlider = document.getElementById('analysis-grid-density');
  if (!wSlider || !dSlider) return;

  const range = lengthSliderRange(false);
  wSlider.min = String(range.min);
  wSlider.max = String(range.max);
  wSlider.step = String(range.step);
  dSlider.min = String(range.min);
  dSlider.max = String(range.max);
  dSlider.step = String(range.step);

  const wDisp = lengthSliderFromMeters(state.pergola.width);
  const dDisp = lengthSliderFromMeters(state.pergola.depth);
  wSlider.value = wDisp.toFixed(1);
  dSlider.value = dDisp.toFixed(1);
  document.getElementById('pergola-width-val').innerText = formatLength(state.pergola.width, 1);
  document.getElementById('pergola-depth-val').innerText = formatLength(state.pergola.depth, 1);

  if (hSlider) {
    const hRange = heightSliderRange(true);
    hSlider.min = String(hRange.min);
    hSlider.max = String(hRange.max);
    hSlider.step = String(hRange.step);
    hSlider.value = lengthSliderFromMeters(state.pergola.height).toFixed(2);
    const hVal = document.getElementById('pergola-height-val');
    if (hVal) hVal.innerText = formatLength(state.pergola.height, 1);
  }

  if (planeSlider) {
    const pRange = heightSliderRange(false);
    planeSlider.min = String(pRange.min);
    planeSlider.max = String(pRange.max);
    planeSlider.step = String(pRange.step);
    planeSlider.value = lengthSliderFromMeters(state.analysisPlaneHeight).toFixed(2);
    const pVal = document.getElementById('analysis-plane-height-val');
    if (pVal) pVal.innerText = formatLength(state.analysisPlaneHeight, 1);
  }

  if (gridSlider) {
    gridSlider.value = String(state.analysisGridDensity);
    const gVal = document.getElementById('analysis-grid-density-val');
    if (gVal) gVal.innerText = `${state.analysisGridDensity}×${state.analysisGridDensity}`;
  }
}

function updateSlidersFromState() {
  updateFootprintSlidersFromState();
  if (state.editorWall) syncSurfaceEditorFromState();
}

function updateUnitLabels() {
  const hotLbl = document.getElementById('hot-hours-label');
  const comLbl = document.getElementById('comfort-hours-label');
  const cldLbl = document.getElementById('cold-hours-label');
  const hotT = toDisplayTemp(UTCI_HOT_C);
  const lowT = toDisplayTemp(UTCI_COMFORT_LOW_C);
  const unit = state.unitSystem === 'imperial' ? '\u00B0F' : '\u00B0C';

  if (hotLbl && comLbl && cldLbl) {
    hotLbl.innerText = `Heat stress (UTCI > ${hotT.toFixed(0)}${unit})`;
    comLbl.innerText = `Comfort (UTCI ${formatUtciThreshold(UTCI_COMFORT_LOW_C, UTCI_HOT_C)})`;
    cldLbl.innerText = `Cold stress (UTCI < ${lowT.toFixed(0)}${unit})`;
  }
}

// ==========================================
// 1. WEATHER FILE PARSER & SYNTHESIZER
// ==========================================

// Helper to determine day of year
function getDayOfYear(date) {
  const start = new Date(date.getFullYear(), 0, 0);
  const diff = date - start;
  const oneDay = 1000 * 60 * 60 * 24;
  return Math.floor(diff / oneDay);
}

// Client-side EPW weather parser
function parseEPW(csvString) {
  const lines = csvString.replace(/^\uFEFF/, '').split(/\r?\n/).map(l => l.trim());
  let locationLineIndex = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].startsWith('LOCATION,')) {
      locationLineIndex = i;
      break;
    }
  }
  
  if (locationLineIndex === -1) {
    throw new Error("Invalid EPW file format: Missing LOCATION header");
  }
  
  const headerParts = lines[locationLineIndex].split(',');
  const metadata = {
    city: headerParts[1]?.trim() || 'Unknown City',
    state: headerParts[2]?.trim() || '',
    country: headerParts[3]?.trim() || '',
    source: headerParts[4]?.trim() || '',
    wmo: headerParts[5]?.trim() || '------',
    lat: parseFloat(headerParts[6]),
    lng: parseFloat(headerParts[7]),
    timeZone: parseFloat(headerParts[8]),
    elevation: parseFloat(headerParts[9]) || 0
  };
  
  const data = [];
  
  for (let i = locationLineIndex + 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    
    const parts = line.split(',');
    if (parts.length < 25) continue;
    
    const year = parseInt(parts[0], 10);
    const month = parseInt(parts[1], 10);
    const day = parseInt(parts[2], 10);
    const hour = parseInt(parts[3], 10);
    
    if (isNaN(year) || isNaN(month) || isNaN(day) || isNaN(hour)) continue;
    
    const jsHour = hour - 1; // Convert 1-24 to 0-23
    const temp = parseFloat(parts[6]); // Dry Bulb Temp
    const rh = parseFloat(parts[8]); // Relative Humidity
    const ghr = parseFloat(parts[13]); // Global Horizontal Radiation (Wh/m2)
    const dnr = parseFloat(parts[14]); // Direct Normal Radiation (Wh/m2)
    const dhr = parseFloat(parts[15]); // Diffuse Horizontal Radiation (Wh/m2)
    const wd = parseFloat(parts[20]); // Wind Direction
    const ws = parseFloat(parts[21]); // Wind Speed
    
    data.push({
      month,
      day,
      hour: jsHour,
      dryBulbTemperature: (temp === 99.9 || !Number.isFinite(temp)) ? null : temp,
      relativeHumidity: rh === 999 ? null : rh,
      globalHorizontalRadiation: ghr === 9999 ? 0 : ghr,
      directNormalRadiation: dnr === 9999 ? 0 : dnr,
      diffuseHorizontalRadiation: dhr === 9999 ? 0 : dhr,
      windDirection: wd === 999 ? null : wd,
      windSpeed: ws === 999 ? null : ws
    });
  }
  
  if (data.length === 0) {
    throw new Error("No weather records found in EPW file.");
  }
  
  return { metadata, data };
}

// Synthetic EPW generator for offline preset cities
function generateSyntheticEPW(config) {
  const { lat, lng, tz, baseTemp, amplitude, diurnal, city, state: st, country } = config;
  let epwString = `LOCATION,${city},${st},${country},Synthetic TMY3,999999,${lat},${lng},${tz},100.0\n`;
  epwString += `DESIGN CONDITIONS,1\n`;
  epwString += `TYPICAL/EXTREME PERIODS,0\n`;
  epwString += `GROUND TEMPERATURES,0\n`;
  epwString += `HOLIDAYS/DAYLIGHT SAVINGS,No,0,0,0\n`;
  epwString += `COMMENTS 1,Synthetic climate file generated programmatically.\n`;
  epwString += `COMMENTS 2,Used for offline comfort optimization testing.\n`;
  epwString += `DATA PERIODS,1,1,Data,Sunday, 1/ 1,12/31\n`;
  
  const daysInMonth = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  
  let dayCount = 0;
  for (let m = 0; m < 12; m++) {
    for (let d = 1; d <= daysInMonth[m]; d++) {
      dayCount++;
      // Seasonal temperature wave
      // July (day ~200) is peak summer in North, winter in South
      const seasonalFactor = Math.sin(((dayCount - 105) / 365) * 2 * Math.PI);
      const dayBaseTemp = baseTemp + amplitude * seasonalFactor;
      
      for (let h = 1; h <= 24; h++) {
        const hourRad = ((h - 1) / 24) * 2 * Math.PI;
        // Diurnal temperature wave peaking at 15:00 (3 PM)
        const diurnalFactor = Math.sin(hourRad - (11 * Math.PI / 12));
        const temp = (dayBaseTemp + diurnal * diurnalFactor).toFixed(1);
        
        // Solar elevation estimation
        const declination = 23.45 * Math.sin(((284 + dayCount) / 365) * 2 * Math.PI) * Math.PI / 180;
        const hourAngle = (15 * (h - 12)) * Math.PI / 180;
        const latRad = lat * Math.PI / 180;
        const sinAlt = Math.sin(latRad) * Math.sin(declination) + Math.cos(latRad) * Math.cos(declination) * Math.cos(hourAngle);
        const alt = Math.asin(sinAlt);
        const altDeg = alt * 180 / Math.PI;
        
        let ghr = 0;
        let dnr = 0;
        let dhr = 0;
        
        if (altDeg > 0) {
          // Clear-sky solar radiation approximation
          const airMass = 1 / (Math.sin(alt) + 0.15 * Math.pow(altDeg + 3.885, -1.253));
          dnr = Math.round(1367 * Math.pow(0.7, Math.pow(airMass, 0.678)));
          ghr = Math.round(dnr * Math.sin(alt) + 50 * Math.sin(alt)); // add diffuse horizontal
          dhr = Math.round(50 * Math.sin(alt));
          if (dnr < 0) dnr = 0;
          if (ghr < 0) ghr = 0;
        }
        
        // Construct standard EPW CSV line
        // Col 6: Temp, Col 8: RH, Col 13: GHR, Col 14: DNR, Col 15: DHR, Col 20: WD, Col 21: WS
        epwString += `2026,${m+1},${d},${h},60,?9?9?9?9E0?9?9?9?9?9?9?9?9?9?9?9?9?9?9?9*9*9?9*9*9,${temp},0,80,101300,0,0,300,${ghr},${dnr},${dhr},0,0,0,0,270,3.0,10,10,15.0,2000,9,999999999,10,0.05,0,88,999,99\n`;
      }
    }
  }
  
  return epwString;
}

// Load weather data into app state and initialize the optimizer
function loadWeatherData(weatherObj) {
  state.weather = weatherObj;

  const country = weatherObj.metadata.country ? weatherObj.metadata.country.trim().toUpperCase() : '';
  const inUSA = (country === 'USA' || country === 'US' || country === 'UNITED STATES' || isCoordsInUSA(weatherObj.metadata.lat, weatherObj.metadata.lng));
  const targetUnit = inUSA ? 'imperial' : 'metric';

  setUnitSystem(targetUnit);

  try {
    const siteRaw = sessionStorage.getItem('comfort-optimizer-site');
    if (siteRaw) {
      const site = JSON.parse(siteRaw);
      if (site.widthFt) state.pergola.width = site.widthFt * 0.3048;
      if (site.depthFt) state.pergola.depth = site.depthFt * 0.3048;
      if (site.evalPlaneIn) state.analysisPlaneHeight = site.evalPlaneIn * 0.0254;
      if (site.gridDensity) state.analysisGridDensity = site.gridDensity;
    }
  } catch { /* ignore */ }

  const meta = weatherObj.metadata;
  document.getElementById('location-title').innerText = `${meta.city}${meta.state ? ', ' + meta.state : ''}`;
  document.getElementById('location-sub').innerText = `${meta.country} | WMO ${meta.wmo} | Lat: ${meta.lat.toFixed(2)} Lng: ${meta.lng.toFixed(2)}`;

  scheduleInitThreeJS();

  markComfortStale();
  updateSolarPosition();
  notifyWeatherLoaded();
  notifyShadingUpdate();

  triggerCanvasResize();
  setTimeout(triggerCanvasResize, 100);
  setTimeout(triggerCanvasResize, 300);
}

/** Wait until the canvas container has layout before first WebGL init. */
function scheduleInitThreeJS(attempt = 0) {
  const container = document.getElementById('canvas-container');
  if (!container) return;
  if (scene && renderer) {
    initThreeJS();
    return;
  }
  const h = container.clientHeight;
  if (h < 40 && attempt < 40) {
    requestAnimationFrame(() => scheduleInitThreeJS(attempt + 1));
    return;
  }
  initThreeJS();
}

// UI Loader Helpers
function showLoader(text) {
  const loader = document.getElementById('loader');
  document.getElementById('loader-text').innerText = text;
  updateLoaderProgress(0, text, '');
  loader.style.display = 'flex';
}

function hideLoader() {
  document.getElementById('loader').style.display = 'none';
  updateLoaderProgress(0, '', '');
}

function updateLoaderText(text) {
  const el = document.getElementById('loader-text');
  if (el) el.innerText = text;
}

function updateLoaderProgress(fraction, text, detail) {
  const pct = Math.max(0, Math.min(100, Math.round((fraction ?? 0) * 100)));
  const bar = document.getElementById('loader-progress-bar');
  if (bar) bar.style.width = `${pct}%`;
  if (text != null && text !== '') updateLoaderText(text);
  const detailEl = document.getElementById('loader-detail');
  if (detailEl) detailEl.innerText = detail ?? '';
}

function lerpByte(a, b, t) {
  return Math.round(a + (b - a) * t);
}

function lerpRgb(c1, c2, t) {
  return [lerpByte(c1[0], c2[0], t), lerpByte(c1[1], c2[1], t), lerpByte(c1[2], c2[2], t)];
}

/** Map average sensor UTCI (°C) → blue (cold) · green (comfort) · orange (hot). */
function utciToRgb(utciC) {
  if (utciC === null || Number.isNaN(utciC)) return [148, 163, 184];
  const COLD = UTCI_COMFORT_LOW_C;
  const HOT = UTCI_HOT_C;
  const BLUE = [59, 130, 246];
  const GREEN = [34, 197, 94];
  const ORANGE = [249, 115, 22];
  const DEEP_ORANGE = [234, 88, 12];
  const MID = (COLD + HOT) * 0.5;

  if (utciC <= COLD) return BLUE;
  if (utciC <= MID) return lerpRgb(BLUE, GREEN, (utciC - COLD) / (MID - COLD));
  if (utciC <= HOT) return lerpRgb(GREEN, ORANGE, (utciC - MID) / (HOT - MID));
  return lerpRgb(ORANGE, DEEP_ORANGE, Math.min(1, (utciC - HOT) / 12));
}

function formatSensorUtciLabel(avgUtciC) {
  if (avgUtciC === null || Number.isNaN(avgUtciC)) return '--';
  const t = toDisplayTemp(avgUtciC);
  const unit = state.unitSystem === 'imperial' ? 'F' : 'C';
  return `${Math.round(t)}°${unit}`;
}

function buildSensorGrid(pergola = state.pergola) {
  const n = Math.max(3, Math.min(15, state.analysisGridDensity));
  const w = pergola.width;
  const d = pergola.depth;
  const sensors = [];
  for (let ix = 0; ix < n; ix++) {
    for (let iz = 0; iz < n; iz++) {
      sensors.push({
        x: -w / 2 + (ix + 0.5) * w / n,
        z: -d / 2 + (iz + 0.5) * d / n,
        ix,
        iz,
        comfortHours: 0,
        daylightHours: 0,
        comfortPct: 0,
        utciSum: 0,
      });
    }
  }
  return sensors;
}

/** EPW wind direction (° from North, direction wind comes FROM) → horizontal unit vector. */
function windSourceUnitVector(windDirDeg) {
  if (windDirDeg === null || Number.isNaN(windDirDeg)) return null;
  const wd = (windDirDeg * Math.PI) / 180;
  return { x: Math.sin(wd), z: -Math.cos(wd) };
}

/** Fraction of wind (0–1) passing through a fin array for the current wind direction. */
function computeWallWindPermeability(wall, windFrom, louvers, pergola) {
  if (!state.louverEnabled[wall] || louvers[wall].count <= 0) return 1;

  const finW = bladeWidthForWall(wall, louvers);
  const windToLen = Math.hypot(windFrom.x, windFrom.z) || 1;
  const wv = {
    x: (-windFrom.x / windToLen) * 0.98,
    y: 0.06,
    z: (-windFrom.z / windToLen) * 0.98,
  };

  const normals = {
    west: [-1, 0, 0],
    east: [1, 0, 0],
    north: [0, 0, -1],
    south: [0, 0, 1],
  };
  const span = wall === 'west' || wall === 'east' ? pergola.depth : pergola.width;
  const spacing = span / Math.max(louvers[wall].count, 1);
  return getLouverTransmission(wv, normals[wall], [0, 1, 0], louvers[wall].rotation, finW, spacing);
}

/**
 * Wind speed at a sensor — EPW speed adjusted by fin permeability, distance, and upwind/leeward walls.
 * Upwind fins (between sensor and incoming wind) reduce speed; nearby leeward fins can channel flow.
 */
function computeSensorWind(row, x, z, pergola = state.pergola, louvers = state.louvers, solidBlocker = null) {
  const base = Math.max(0.5, row.windSpeed ?? 0.5);
  const windFrom = windSourceUnitVector(row.windDirection);
  if (!windFrom) return Math.max(0.5, base * 0.7);

  let multiplier = 1;
  const w = pergola.width;
  const d = pergola.depth;
  const falloff = Math.min(w, d) * 0.42;

  const walls = [
    { key: 'west', inward: x + w / 2, upwind: windFrom.x < -0.08, leeward: windFrom.x > 0.08 },
    { key: 'east', inward: w / 2 - x, upwind: windFrom.x > 0.08, leeward: windFrom.x < -0.08 },
    { key: 'north', inward: z + d / 2, upwind: windFrom.z < -0.08, leeward: windFrom.z > 0.08 },
    { key: 'south', inward: d / 2 - z, upwind: windFrom.z > 0.08, leeward: windFrom.z < -0.08 },
  ];

  for (const wall of walls) {
    const perm = computeWallWindPermeability(wall.key, windFrom, louvers, pergola);
    const block = 1 - perm;

    if (wall.upwind) {
      const dist = Math.max(0, wall.inward);
      const influence = Math.exp(-dist / falloff);
      multiplier *= 1 - influence * block * 0.9;
    }

    if (wall.leeward && block > 0.02) {
      const dist = Math.max(0, wall.inward);
      const channel = Math.exp(-dist / (falloff * 0.55)) * block * 0.14;
      multiplier *= 1 + channel;
    }
  }

  if (state.louverEnabled.roof && louvers.roof.count > 1) {
    const hRatio = state.analysisPlaneHeight / Math.max(pergola.height, 0.5);
    multiplier *= 0.86 + 0.14 * hRatio;
  }

  if (solidBlocker) {
    multiplier *= solidBlockerWindFactor(windFrom, x, z, solidBlocker, pergola);
  }

  return Math.max(0.5, Math.min(17, base * multiplier));
}

/** Full UTCI at one sensor: air temp, RH, directionally sheltered wind, shaded GHI → MRT → UTCI. */
function computeSensorUtci(row, solarTrans, x, z, pergola = state.pergola, louvers = state.louvers, solidBlocker = null) {
  const ta = row.dryBulbTemperature;
  if (ta === null || Number.isNaN(ta)) return null;
  const rh = row.relativeHumidity ?? 50;
  const wind = computeSensorWind(row, x, z, pergola, louvers, solidBlocker);
  const ghi = row.globalHorizontalRadiation ?? 0;
  const tmrt = estimateMeanRadiantTemp(ta, ghi, wind, solarTrans);
  return calcUTCI(ta, tmrt, wind, rh);
}

/** Extra solid shade (100% opaque) blocking sun and wind at one candidate location. */
function solidBlockerSunBlock(sunVector, sx, sz, blocker, pergola) {
  if (!blocker) return 0;
  const w = pergola.width;
  const d = pergola.depth;
  const falloff = Math.min(w, d) * 0.45;

  if (blocker.kind === 'wall-panel') {
    const wall = blocker.wall;
    const along = wall === 'west' || wall === 'east' ? Math.abs(sz - blocker.z) : Math.abs(sx - blocker.x);
    if (along > blocker.span * 0.55) return 0;
    let facing = 0;
    let inward = 0;
    if (wall === 'west') {
      facing = Math.max(0, -sunVector.x);
      inward = sx + w / 2;
    } else if (wall === 'east') {
      facing = Math.max(0, sunVector.x);
      inward = w / 2 - sx;
    } else if (wall === 'north') {
      facing = Math.max(0, -sunVector.z);
      inward = sz + d / 2;
    } else if (wall === 'south') {
      facing = Math.max(0, sunVector.z);
      inward = d / 2 - sz;
    }
    if (facing <= 0.03) return 0;
    return Math.min(1, facing * Math.exp(-Math.max(0, inward) / falloff));
  }

  if (blocker.kind === 'post') {
    const dx = sx - blocker.x;
    const dz = sz - blocker.z;
    const horizDist = Math.hypot(dx, dz);
    const sunHoriz = Math.hypot(sunVector.x, sunVector.z);
    if (sunHoriz < 0.04) return 0;
    const sunUx = sunVector.x / sunHoriz;
    const sunUz = sunVector.z / sunHoriz;
    const dNorm = Math.max(horizDist, 0.08);
    const align = -(sunUx * (dx / dNorm) + sunUz * (dz / dNorm));
    if (align <= 0.08) return 0;
    return Math.min(0.98, align * Math.exp(-horizDist / Math.max(blocker.span * 4, 0.5)));
  }
  return 0;
}

function solidBlockerWindFactor(windFrom, sx, sz, blocker, pergola) {
  if (!blocker) return 1;
  const w = pergola.width;
  const d = pergola.depth;
  const falloff = Math.min(w, d) * 0.42;

  if (blocker.kind === 'wall-panel') {
    const wall = blocker.wall;
    const upwind =
      (wall === 'west' && windFrom.x < -0.08) ||
      (wall === 'east' && windFrom.x > 0.08) ||
      (wall === 'north' && windFrom.z < -0.08) ||
      (wall === 'south' && windFrom.z > 0.08);
    if (!upwind) return 1;
    const along = wall === 'west' || wall === 'east' ? Math.abs(sz - blocker.z) : Math.abs(sx - blocker.x);
    if (along > blocker.span * 0.55) return 1;
    const inward =
      wall === 'west' ? sx + w / 2 :
      wall === 'east' ? w / 2 - sx :
      wall === 'north' ? sz + d / 2 :
      d / 2 - sz;
    return 1 - Math.min(0.92, Math.exp(-Math.max(0, inward) / falloff) * 0.92);
  }

  if (blocker.kind === 'post') {
    const wx = -windFrom.x;
    const wz = -windFrom.z;
    const dx = sx - blocker.x;
    const dz = sz - blocker.z;
    const windLen = Math.hypot(wx, wz) || 1;
    const align = (wx / windLen) * dx + (wz / windLen) * dz;
    if (align <= 0.05) return 1;
    const dist = Math.hypot(dx, dz);
    return 1 - Math.min(0.78, Math.exp(-dist / Math.max(blocker.span * 5, 0.5)) * 0.78);
  }
  return 1;
}

function bladeWidthForWall(wall, louvers = state.louvers) {
  const w = louvers[wall]?.width;
  return w != null ? w : (wall === 'roof' ? 0.18 : 0.15);
}

/** Shift sun vector for fin-array phase at sensor position along a wall (matches roof slat phase logic). */
function sunVectorWithFinPhase(sunVector, wall, coord, span, count) {
  if (count <= 0) return sunVector;
  const spacing = span / Math.max(count, 1);
  const startCoord = -span / 2 + 0.15;
  const rel = coord - startCoord;
  const phaseOffset = ((rel % spacing) + spacing) % spacing - spacing / 2;
  const bump = (phaseOffset / Math.max(spacing, 0.01)) * 0.12;
  if (wall === 'west' || wall === 'east') {
    return { x: sunVector.x, y: sunVector.y, z: sunVector.z + bump };
  }
  return { x: sunVector.x + bump, y: sunVector.y, z: sunVector.z };
}

function processOccupiedHourForSensors(hour, sensors, louvers, pergola, solidBlocker = null) {
  const { row, sunVector, rad } = hour;
  const utciOpenSamples = [];
  const utciShadedSamples = [];
  let vertTransSum = 0;

  for (const sensor of sensors) {
    let trans = computePointSolarTransmission(
      sunVector, sensor.x, sensor.z, louvers, pergola, solidBlocker,
    );
    const utci = computeSensorUtci(row, trans, sensor.x, sensor.z, pergola, louvers, solidBlocker);
    if (utci !== null && !Number.isNaN(utci)) {
      sensor.daylightHours++;
      sensor.utciSum += utci;
      if (classifyUTCI(utci) === 'comfort') sensor.comfortHours++;
      utciShadedSamples.push(utci);
    }
    const utciOpen = computeSensorUtci(row, 1, sensor.x, sensor.z, pergola, louvers);
    if (utciOpen !== null) utciOpenSamples.push(utciOpen);
    vertTransSum += computeVerticalSolarTransmission(sunVector, louvers, pergola);
  }

  const kpi = { hotSun: 0, hotBlocked: 0, coldSun: 0, coldAdmitted: 0 };
  if (rad <= 0 || utciOpenSamples.length === 0 || utciShadedSamples.length === 0) return kpi;

  const utciOpen = utciOpenSamples.reduce((a, b) => a + b, 0) / utciOpenSamples.length;
  const utciShaded = utciShadedSamples.reduce((a, b) => a + b, 0) / utciShadedSamples.length;
  const avgVertTrans = vertTransSum / sensors.length;

  if (utciOpen > UTCI_HOT_C) {
    kpi.hotSun = rad;
    const reduction = Math.max(0, utciOpen - utciShaded);
    const excess = Math.max(0.5, utciOpen - UTCI_HOT_C);
    kpi.hotBlocked = rad * Math.min(1, reduction / excess);
  } else if (utciOpen < UTCI_COMFORT_LOW_C) {
    kpi.coldSun = rad;
    kpi.coldAdmitted = rad * avgVertTrans;
  }
  return kpi;
}

function finalizeSensorComfortResults(sensors) {
  for (const s of sensors) {
    s.comfortPct = s.daylightHours > 0 ? (s.comfortHours / s.daylightHours) * 100 : 0;
    s.avgUtci = s.daylightHours > 0 ? s.utciSum / s.daylightHours : null;
  }
  const overall = sensors.length > 0
    ? sensors.reduce((acc, s) => acc + s.comfortPct, 0) / sensors.length
    : 0;
  return overall;
}

function evaluateSensorGridComfortSync(louvers, occupiedHours, pergola = state.pergola, solidBlocker = null) {
  const sensors = buildSensorGrid(pergola);
  let hotSunTotal = 0;
  let hotSunBlocked = 0;
  let coldSunTotal = 0;
  let coldSunAdmitted = 0;

  for (const hour of occupiedHours) {
    const kpi = processOccupiedHourForSensors(hour, sensors, louvers, pergola, solidBlocker);
    hotSunTotal += kpi.hotSun;
    hotSunBlocked += kpi.hotBlocked;
    coldSunTotal += kpi.coldSun;
    coldSunAdmitted += kpi.coldAdmitted;
  }

  const overall = finalizeSensorComfortResults(sensors);
  return {
    sensors,
    overall,
    hotSunBlocked: hotSunTotal > 0 ? (hotSunBlocked / hotSunTotal) * 100 : 0,
    coldSunAdmitted: coldSunTotal > 0 ? (coldSunAdmitted / coldSunTotal) * 100 : 0,
  };
}

async function evaluateSensorGridComfortAsync(louvers, occupiedHours, pergola, onProgress, isCancelled) {
  const sensors = buildSensorGrid(pergola);
  let hotSunTotal = 0;
  let hotSunBlocked = 0;
  let coldSunTotal = 0;
  let coldSunAdmitted = 0;
  const total = occupiedHours.length;
  let hourIdx = 0;

  while (hourIdx < total) {
    if (isCancelled && isCancelled()) return null;
    const batchEnd = Math.min(hourIdx + 48, total);
    for (; hourIdx < batchEnd; hourIdx++) {
      const kpi = processOccupiedHourForSensors(occupiedHours[hourIdx], sensors, louvers, pergola);
      hotSunTotal += kpi.hotSun;
      hotSunBlocked += kpi.hotBlocked;
      coldSunTotal += kpi.coldSun;
      coldSunAdmitted += kpi.coldAdmitted;
    }
    if (onProgress) onProgress(hourIdx / total);
    await new Promise(resolve => requestAnimationFrame(resolve));
  }

  const overall = finalizeSensorComfortResults(sensors);
  return {
    sensors,
    overall,
    hotSunBlocked: hotSunTotal > 0 ? (hotSunBlocked / hotSunTotal) * 100 : 0,
    coldSunAdmitted: coldSunTotal > 0 ? (coldSunAdmitted / coldSunTotal) * 100 : 0,
  };
}

function applyComfortResults(result) {
  if (!result) return;
  state.sensorGrid = result.sensors;
  state.comfortScore = result.overall;
  state.hotSunBlocked = result.hotSunBlocked;
  state.coldSunAdmitted = result.coldSunAdmitted;
  state.comfortCalcStale = false;

  document.getElementById('comfort-score').innerText = `${result.overall.toFixed(0)}%`;
  document.getElementById('blocked-sun-kpi').innerText = `${result.hotSunBlocked.toFixed(1)}%`;
  document.getElementById('admitted-sun-kpi').innerText = `${result.coldSunAdmitted.toFixed(1)}%`;
  document.getElementById('calc-utci-btn')?.classList.remove('is-stale');

  const scoreLabel = document.getElementById('comfort-label');
  if (result.overall >= 50) {
    scoreLabel.innerText = 'No thermal stress (majority of occupied daylight hours, sensor average)';
    scoreLabel.className = 'comfort-status status-comfort';
  } else if (result.overall >= 25) {
    scoreLabel.innerText = 'Mixed thermal stress across analysis sensors';
    scoreLabel.className = 'comfort-status status-cold';
  } else {
    scoreLabel.innerText = 'Frequent thermal stress across analysis sensors';
    scoreLabel.className = 'comfort-status status-hot';
  }

  updateSensorComfortVisualization(result.sensors);
  notifyShadingUpdate();
}

function markComfortStale() {
  if (!state.weather) return;
  state.comfortCalcStale = true;
  state.shadeImpactStale = true;
  document.getElementById('calc-utci-btn')?.classList.add('is-stale');
  document.getElementById('calc-shade-impact-btn')?.classList.add('is-stale');
  const scoreLabel = document.getElementById('comfort-label');
  if (scoreLabel) {
    scoreLabel.innerText = 'Configuration changed — click Calculate UTCI to refresh sensor analysis';
    scoreLabel.className = 'comfort-status status-stale';
  }
}

function markShadeImpactStale() {
  state.shadeImpactStale = true;
  document.getElementById('calc-shade-impact-btn')?.classList.add('is-stale');
}

function estimateSensorCalcMs(occupiedHours, pergola = state.pergola) {
  const n = Math.max(3, Math.min(15, state.analysisGridDensity));
  return Math.round(occupiedHours.length * n * n * 0.08);
}

function formatEstimateMs(ms) {
  if (ms < 1000) return 'a few seconds';
  if (ms < 60000) return `~${Math.ceil(ms / 1000)} sec`;
  return `~${Math.ceil(ms / 60000)} min`;
}

/** Candidate solid-shade slots: perimeter wall segments + interior grid posts. */
function buildShadeImpactCandidates(pergola = state.pergola) {
  const n = Math.max(3, Math.min(15, state.analysisGridDensity));
  const w = pergola.width;
  const d = pergola.depth;
  const candidates = [];

  for (const wall of ['west', 'east', 'north', 'south']) {
    const span = wall === 'west' || wall === 'east' ? d : w;
    const seg = span / n;
    for (let i = 0; i < n; i++) {
      const t = -span / 2 + (i + 0.5) * seg;
      let x = 0;
      let z = 0;
      if (wall === 'west') { x = -w / 2; z = t; }
      else if (wall === 'east') { x = w / 2; z = t; }
      else if (wall === 'north') { x = t; z = -d / 2; }
      else { x = t; z = d / 2; }
      candidates.push({
        id: `${wall}-${i}`,
        kind: 'wall-panel',
        wall,
        x,
        z,
        span: seg,
        ix: i,
        iz: -1,
      });
    }
  }

  for (let ix = 0; ix < n; ix++) {
    for (let iz = 0; iz < n; iz++) {
      candidates.push({
        id: `post-${ix}-${iz}`,
        kind: 'post',
        x: -w / 2 + (ix + 0.5) * w / n,
        z: -d / 2 + (iz + 0.5) * d / n,
        span: Math.min(w, d) / n * 0.38,
        ix,
        iz,
      });
    }
  }
  return candidates;
}

function impactToRgba(impact, maxImpact) {
  if (impact <= 0.05) return [148, 163, 184, 40];
  const t = Math.min(1, impact / Math.max(maxImpact, 0.35));
  const [r, g, b] = lerpRgb([180, 190, 200], [250, 204, 21], t * 0.65);
  const [r2, g2, b2] = lerpRgb([r, g, b], [249, 115, 22], Math.max(0, t - 0.5) * 2);
  const alpha = Math.round(80 + t * 160);
  return [r2, g2, b2, alpha];
}

function clearShadeImpactVisuals() {
  for (const mesh of shadeImpactVisualNodes.meshes) {
    pergolaGroup?.remove(mesh);
    mesh.geometry?.dispose();
    mesh.material?.dispose();
  }
  shadeImpactVisualNodes.meshes = [];
}

function buildShadeImpactVisuals(pergola = state.pergola) {
  clearShadeImpactVisuals();
  if (!state.shadeImpactGrid.length) return;

  const maxImpact = Math.max(...state.shadeImpactGrid.map(c => c.impact), 0.35);
  const deckHeight = 0.08;
  const panelH = pergola.height - 0.05;
  const thick = 0.04;

  for (const cell of state.shadeImpactGrid) {
    const [r, g, b, a] = impactToRgba(cell.impact, maxImpact);
    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(r / 255, g / 255, b / 255),
      transparent: true,
      opacity: a / 255,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    let mesh;
    if (cell.kind === 'wall-panel') {
      const isEw = cell.wall === 'west' || cell.wall === 'east';
      const geo = new THREE.BoxGeometry(
        isEw ? thick : cell.span * 0.92,
        panelH,
        isEw ? cell.span * 0.92 : thick,
      );
      mesh = new THREE.Mesh(geo, mat);
      const inset = 0.02;
      let px = cell.x;
      let pz = cell.z;
      if (cell.wall === 'west') px += inset;
      if (cell.wall === 'east') px -= inset;
      if (cell.wall === 'north') pz += inset;
      if (cell.wall === 'south') pz -= inset;
      mesh.position.set(px, deckHeight + panelH / 2, pz);
    } else {
      const geo = new THREE.CylinderGeometry(cell.span * 0.45, cell.span * 0.45, panelH, 10);
      mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(cell.x, deckHeight + panelH / 2, cell.z);
    }
    mesh.visible = state.showShadeImpact;
    mesh.userData.shadeImpact = true;
    pergolaGroup.add(mesh);
    shadeImpactVisualNodes.meshes.push(mesh);
  }
}

async function calculateShadeImpactGrid() {
  if (!state.weather) return;

  const daylightHours = buildDaylightHourCache();
  const candidates = buildShadeImpactCandidates();
  const estMs = estimateSensorCalcMs(daylightHours) * candidates.length;

  showLoader(`Scoring ${candidates.length} shade locations (${formatEstimateMs(estMs)})…`);
  updateLoaderProgress(0, null, 'Baseline comfort vs. one solid panel per slot');

  await new Promise(resolve => setTimeout(resolve, 0));

  const baseline = evaluateSensorGridComfortSync(state.louvers, daylightHours).overall;
  const results = [];

  for (let i = 0; i < candidates.length; i++) {
    const candidate = candidates[i];
    const trial = evaluateSensorGridComfortSync(state.louvers, daylightHours, state.pergola, candidate);
    results.push({ ...candidate, impact: trial.overall - baseline });
    updateLoaderProgress(
      (i + 1) / candidates.length,
      `Scoring shade locations… ${Math.round(((i + 1) / candidates.length) * 100)}%`,
      `${i + 1} / ${candidates.length} · best so far +${Math.max(...results.map(r => r.impact), 0).toFixed(1)}%`,
    );
    if (i % 2 === 0) await new Promise(resolve => setTimeout(resolve, 0));
  }

  state.shadeImpactGrid = results.sort((a, b) => b.impact - a.impact);
  state.shadeImpactStale = false;
  state.showShadeImpact = true;
  document.getElementById('calc-shade-impact-btn')?.classList.remove('is-stale');
  buildShadeImpactVisuals();
  applyShadeImpactVisibility();
  hideLoader();
}

function applyShadeImpactVisibility() {
  const show = state.showShadeImpact && state.shadeImpactGrid.length > 0;
  for (const mesh of shadeImpactVisualNodes.meshes) mesh.visible = show;
  const chip = document.getElementById('toggle-shade-impact');
  if (chip) {
    chip.classList.toggle('is-on', state.showShadeImpact);
    chip.setAttribute('aria-pressed', state.showShadeImpact ? 'true' : 'false');
    chip.toggleAttribute('disabled', state.shadeImpactGrid.length === 0);
  }
}

/** Simple seated figure for scale reference on the patio. */
function buildSimplePerson({ x, z, rotationY, deckHeight, shirtHex, pantsHex }) {
  const group = new THREE.Group();
  group.position.set(x, deckHeight, z);
  group.rotation.y = rotationY;

  const skinMat = new THREE.MeshStandardMaterial({ color: 0xe8b896, roughness: 0.85 });
  const shirtMat = new THREE.MeshStandardMaterial({ color: shirtHex, roughness: 0.9 });
  const pantsMat = new THREE.MeshStandardMaterial({ color: pantsHex, roughness: 0.9 });
  const hairMat = new THREE.MeshStandardMaterial({ color: 0x3d2c24, roughness: 0.95 });

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.1, 14, 14), skinMat);
  head.position.set(0, 0.92, 0.08);
  head.castShadow = true;
  group.add(head);

  const hair = new THREE.Mesh(new THREE.SphereGeometry(0.102, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), hairMat);
  hair.position.copy(head.position);
  hair.position.y += 0.02;
  group.add(hair);

  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 0.38, 12), shirtMat);
  torso.position.set(0, 0.62, 0.02);
  torso.castShadow = true;
  group.add(torso);

  const legL = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.06, 0.42, 8), pantsMat);
  legL.position.set(-0.09, 0.28, 0.22);
  legL.rotation.x = -Math.PI / 2.2;
  legL.castShadow = true;
  group.add(legL);

  const legR = legL.clone();
  legR.position.x = 0.09;
  group.add(legR);

  const armL = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.045, 0.28, 8), shirtMat);
  armL.position.set(-0.2, 0.68, 0.05);
  armL.rotation.z = 0.35;
  group.add(armL);

  const armR = armL.clone();
  armR.position.x = 0.2;
  armR.rotation.z = -0.35;
  group.add(armR);

  return group;
}

// ==========================================
// 3. THREE.JS 3D VIEWPORT ENGINE
// ==========================================
let scene, camera, renderer, controls;
let pergolaGroup;
let roofSlats = [];
let westFins = [];
let eastFins = [];
let northFins = [];
let southFins = [];
/** Deck, posts, beams, furniture — opacity/hide applies here only, not louvers. */
let structureMeshes = [];
let sunSphere, sunLight, sunPathLine;
const sunDistance = 35;

function isSoftwareWebGL(webglRenderer) {
  try {
    const gl = webglRenderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (!ext) return false;
    const name = gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '';
    return /swiftshader|llvmpipe|software|basic render/i.test(name);
  } catch {
    return false;
  }
}

function createWebGLRenderer() {
  const contextAttributes = {
    alpha: false,
    antialias: true,
    depth: true,
    stencil: false,
    failIfMajorPerformanceCaveat: false,
    powerPreference: 'default',
  };

  try {
    const direct = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      failIfMajorPerformanceCaveat: false,
      powerPreference: 'default',
    });
    if (direct.getContext()) return direct;
    direct.dispose();
  } catch {
    // Fall through to explicit context creation
  }

  const canvas = document.createElement('canvas');
  const tryGl = (id) => {
    try {
      return canvas.getContext(id, contextAttributes);
    } catch {
      return null;
    }
  };

  let gl = tryGl('webgl2');
  if (!gl) gl = tryGl('webgl') || tryGl('experimental-webgl');
  if (!gl) throw new Error('Unable to create a WebGL rendering context.');

  return new THREE.WebGLRenderer({
    canvas,
    context: gl,
    antialias: true,
    alpha: false,
    failIfMajorPerformanceCaveat: false,
  });
}

function initThreeJS() {
  const container = document.getElementById('canvas-container');
  if (!container) return;

  // Module may persist across soft navigations — rebuild geometry and reattach canvas.
  if (scene && renderer) {
    if (!container.contains(renderer.domElement)) {
      container.appendChild(renderer.domElement);
    }
    if (!pergolaGroup) {
      pergolaGroup = new THREE.Group();
      scene.add(pergolaGroup);
    }
    buildPergolaGeometry();
    updateSolarPosition();
    wireCanvasSurfacePicks();
    triggerCanvasResize();
    ensureRenderLoop();
    return;
  }

  const width = container.clientWidth || window.innerWidth;
  const height = container.clientHeight || window.innerHeight;
  
  // Scene background
  // Slightly off-white improves contrast for faint architectural outlines.
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0xf8fafc);
  scene.fog = null;
  
  // Camera Setup
  camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 1000);
  camera.position.set(8, 6, 12);
  
  // Renderer: allow software WebGL (no hardware-acceleration requirement)
  try {
    renderer = createWebGLRenderer();
    renderer.setSize(width, height);
    const pixelRatio = Math.min(window.devicePixelRatio || 1, isSoftwareWebGL(renderer) ? 1 : 2);
    renderer.setPixelRatio(pixelRatio);
    const useShadows = !isSoftwareWebGL(renderer);
    renderer.shadowMap.enabled = useShadows;
    if (useShadows) {
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    }
    container.appendChild(renderer.domElement);
  } catch (e) {
    console.error("WebGL failed to initialize:", e);
    container.innerHTML = `
      <div style="display: flex; flex-direction: column; align-items: center; justify-content: center; height: 100%; padding: 20px; text-align: center; color: var(--text-muted); font-family: 'Inter', sans-serif; background: #f8fafc;">
        <svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="color: var(--hot); margin-bottom: 16px;"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line></svg>
        <h3 style="margin-bottom: 8px; color: var(--text); font-weight: 600;">3D view unavailable</h3>
        <p style="max-width: 400px; font-size: 0.85rem; line-height: 1.4; margin: 0 auto; white-space: normal;">This browser could not create a WebGL context. Weather data and map selection still work; try another browser if you need the 3D pergola view.</p>
      </div>
    `;
    scene = null;
    return;
  }
  
  // OrbitControls Setup
  controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.05;
  controls.maxPolarAngle = Math.PI / 2 - 0.05; // Lock camera from going below ground
  controls.minDistance = 3;
  controls.maxDistance = 60;
  controls.target.set(0, 1.2, 0);
  
  // Lighting Rig
  const ambientLight = new THREE.AmbientLight(0xffffff, 0.65);
  scene.add(ambientLight);
  
  // Directional Sun Light
  sunLight = new THREE.DirectionalLight(0xffffff, 0.85);
  const enableShadows = renderer.shadowMap.enabled;
  sunLight.castShadow = enableShadows;
  if (enableShadows) {
    sunLight.shadow.mapSize.width = 2048;
    sunLight.shadow.mapSize.height = 2048;
    sunLight.shadow.camera.near = 0.5;
    sunLight.shadow.camera.far = 120;
    const d = 6;
    sunLight.shadow.camera.left = -d;
    sunLight.shadow.camera.right = d;
    sunLight.shadow.camera.top = d;
    sunLight.shadow.camera.bottom = -d;
    sunLight.shadow.bias = -0.0005;
  }
  scene.add(sunLight);
  
  // Visual Sun Sphere representation
  const sunGeo = new THREE.SphereGeometry(0.8, 16, 16);
  const sunMat = new THREE.MeshBasicMaterial({ color: 0xffdb4d });
  sunSphere = new THREE.Mesh(sunGeo, sunMat);
  scene.add(sunSphere);
  
  // Sun path ribbon/line
  const sunPathGeo = new THREE.BufferGeometry();
  const sunPathMat = new THREE.LineDashedMaterial({ 
    color: 0xffa500, 
    dashSize: 0.5, 
    gapSize: 0.3,
    opacity: 0.35,
    transparent: true
  });
  sunPathLine = new THREE.Line(sunPathGeo, sunPathMat);
  scene.add(sunPathLine);
  
  // Group for the entire Pergola assembly
  pergolaGroup = new THREE.Group();
  scene.add(pergolaGroup);
  
  // Build pergola geometry
  buildPergolaGeometry();
  
  wireCanvasSurfacePicks();
  
  ensureRenderLoop();

  // Resize Handler
  window.addEventListener('resize', triggerCanvasResize);
}

let renderLoopStarted = false;

function ensureRenderLoop() {
  if (renderLoopStarted || !renderer || !scene || !camera) return;
  renderLoopStarted = true;
  function animate() {
    requestAnimationFrame(animate);
    controls?.update();
    renderer.render(scene, camera);
  }
  animate();
}

function triggerCanvasResize() {
  if (!renderer || !camera) return;
  const container = document.getElementById('canvas-container');
  if (!container) return;
  const w = container.clientWidth || window.innerWidth;
  const h = container.clientHeight || window.innerHeight;
  if (w === 0 || h === 0) return;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
}

function wireCanvasSurfacePicks() {
  if (!renderer?.domElement || !camera || !pergolaGroup) return;

  let pointerDown = null;

  const onPointerDown = (e) => {
    pointerDown = { x: e.clientX, y: e.clientY };
  };

  const onPointerUp = (e) => {
    if (!pointerDown) return;
    const dx = e.clientX - pointerDown.x;
    const dy = e.clientY - pointerDown.y;
    pointerDown = null;
    if (dx * dx + dy * dy > 64) return;

    const rect = renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(ndc, camera);
    const hits = raycaster.intersectObjects(pergolaGroup.children, true);
    for (const hit of hits) {
      let node = hit.object;
      while (node) {
        if (node.userData?.editorSurface === 'footprint') {
          openFootprintEditor();
          return;
        }
        node = node.parent;
      }
    }
  };

  renderer.domElement.addEventListener('pointerdown', onPointerDown);
  renderer.domElement.addEventListener('pointerup', onPointerUp);
}

// Utility to overlay mesh edge outline segments in black (Cortex architectural vibe)
function applyArchitecturalOutline(mesh) {
  const edges = new THREE.EdgesGeometry(mesh.geometry);
  const line = new THREE.LineSegments(edges, new THREE.LineBasicMaterial({
    color: 0x000000,
    transparent: true,
    opacity: 0.18
  }));
  mesh.add(line);
}

function addStructureMesh(mesh) {
  structureMeshes.push(mesh);
  pergolaGroup.add(mesh);
  applyArchitecturalOutline(mesh);
  return mesh;
}

function applyStructureOpacityToObject(obj, opacity) {
  obj.traverse((child) => {
    if (!child.material) return;
    if (child.isMesh || child.isLineSegments) {
      child.material.transparent = opacity < 1;
      child.material.opacity = child.isLineSegments ? opacity * 0.08 : opacity;
      child.visible = opacity > 0.005;
    }
  });
}

function ensureLouversFullyVisible() {
  const louverGroups = [...roofSlats, ...westFins, ...eastFins, ...northFins, ...southFins];
  for (const group of louverGroups) {
    group.traverse((child) => {
      if (!child.material) return;
      child.visible = true;
      child.material.transparent = false;
      child.material.opacity = 1;
    });
  }
}

function buildAnalysisPlaneVisual() {
  sensorVisualNodes.sensorDots = [];
  sensorVisualNodes.sensorLabels = [];

  const y = analysisPlaneY();
  const w = state.pergola.width;
  const d = state.pergola.depth;
  const n = Math.max(3, Math.min(15, state.analysisGridDensity));

  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  sensorVisualNodes.heatmapCanvas = canvas;
  const texture = new THREE.CanvasTexture(canvas);
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;

  const planeGeo = new THREE.PlaneGeometry(w, d);
  const planeMat = new THREE.MeshBasicMaterial({
    map: texture,
    transparent: true,
    opacity: 0.96,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  sensorVisualNodes.planeMat = planeMat;
  const plane = new THREE.Mesh(planeGeo, planeMat);
  plane.rotation.x = -Math.PI / 2;
  plane.position.y = y;
  pergolaGroup.add(plane);
  sensorVisualNodes.planeMesh = plane;

  const edgeMat = new THREE.LineBasicMaterial({ color: 0x1e40af, transparent: true, opacity: 0.55 });
  const edges = new THREE.LineSegments(new THREE.EdgesGeometry(planeGeo), edgeMat);
  edges.rotation.x = -Math.PI / 2;
  edges.position.y = y + 0.003;
  pergolaGroup.add(edges);
  sensorVisualNodes.planeEdges = edges;

  const dotRadius = Math.min(w, d) * 0.007;
  for (let ix = 0; ix < n; ix++) {
    for (let iz = 0; iz < n; iz++) {
      const x = -w / 2 + (ix + 0.5) * w / n;
      const z = -d / 2 + (iz + 0.5) * d / n;
      const dotGeo = new THREE.SphereGeometry(dotRadius, 6, 6);
      const dotMat = new THREE.MeshBasicMaterial({ color: 0x64748b });
      const dot = new THREE.Mesh(dotGeo, dotMat);
      dot.position.set(x, y + 0.012, z);
      pergolaGroup.add(dot);
      sensorVisualNodes.sensorDots.push(dot);

      const label = makeSensorLabelSprite('--');
      label.position.set(x, y + 0.065, z);
      pergolaGroup.add(label);
      sensorVisualNodes.sensorLabels.push(label);
    }
  }

  if (state.sensorGrid.length) updateSensorComfortVisualization(state.sensorGrid);
  applyAnalysisVisualVisibility();
}

const SENSOR_LABEL_DPR = Math.min(3, typeof window !== 'undefined' ? window.devicePixelRatio || 2 : 2);
const SENSOR_LABEL_LOGICAL_W = 88;
const SENSOR_LABEL_LOGICAL_H = 34;

function sensorLabelScale() {
  const span = Math.min(state.pergola.width, state.pergola.depth);
  return { x: span * 0.155, y: span * 0.052 };
}

function drawSensorLabelText(ctx, canvas, text) {
  const dpr = SENSOR_LABEL_DPR;
  const lw = SENSOR_LABEL_LOGICAL_W;
  const lh = SENSOR_LABEL_LOGICAL_H;

  canvas.width = lw * dpr;
  canvas.height = lh * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, lw, lh);

  const lines = text.split('\n');
  const cx = lw / 2;
  const drawLine = (line, y, font) => {
    ctx.font = font;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#000000';
    ctx.fillText(line, cx, y);
  };

  if (lines.length > 1) {
    drawLine(lines[0], lh * 0.36, '600 11px Inter, ui-sans-serif, sans-serif');
    drawLine(lines[1], lh * 0.68, '500 10px Inter, ui-sans-serif, sans-serif');
  } else {
    drawLine(text, lh / 2, '600 11px Inter, ui-sans-serif, sans-serif');
  }
}

function configureSensorLabelTexture(tex) {
  tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = renderer?.capabilities?.getMaxAnisotropy?.() ?? 1;
}

function makeSensorLabelSprite(text) {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  drawSensorLabelText(ctx, canvas, text);
  const tex = new THREE.CanvasTexture(canvas);
  configureSensorLabelTexture(tex);
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  const scale = sensorLabelScale();
  sprite.scale.set(scale.x, scale.y, 1);
  sprite.userData.canvas = canvas;
  sprite.userData.ctx = ctx;
  sprite.userData.tex = tex;
  return sprite;
}

function setSensorLabelText(sprite, text) {
  const { canvas, ctx, tex } = sprite.userData;
  drawSensorLabelText(ctx, canvas, text);
  configureSensorLabelTexture(tex);
  tex.needsUpdate = true;
}

function applyAnalysisVisualVisibility() {
  const showPlane = state.showAnalysisPlane;
  const showLabels = state.showSensorLabels && showPlane;
  if (sensorVisualNodes.planeMesh) sensorVisualNodes.planeMesh.visible = showPlane;
  if (sensorVisualNodes.planeEdges) sensorVisualNodes.planeEdges.visible = showPlane;
  for (const dot of sensorVisualNodes.sensorDots) dot.visible = showPlane;
  for (const label of sensorVisualNodes.sensorLabels) label.visible = showLabels;

  document.getElementById('toggle-analysis-plane')?.classList.toggle('is-on', showPlane);
  document.getElementById('toggle-analysis-plane')?.setAttribute('aria-pressed', showPlane ? 'true' : 'false');
  document.getElementById('toggle-sensor-labels')?.classList.toggle('is-on', state.showSensorLabels);
  document.getElementById('toggle-sensor-labels')?.setAttribute('aria-pressed', state.showSensorLabels ? 'true' : 'false');
  document.getElementById('toggle-sensor-labels')?.toggleAttribute('disabled', !showPlane);
}

function sampleSensorUtciAtCell(sensors, n, ix, iz) {
  const s = sensors.find(item => item.ix === ix && item.iz === iz);
  return s?.avgUtci ?? (UTCI_COMFORT_LOW_C + UTCI_HOT_C) * 0.5;
}

function updateSensorComfortVisualization(sensors) {
  if (!sensors?.length || !sensorVisualNodes.heatmapCanvas) return;
  const n = Math.max(3, Math.min(15, state.analysisGridDensity));
  const canvas = sensorVisualNodes.heatmapCanvas;
  const ctx = canvas.getContext('2d');
  const res = canvas.width;
  const cellW = res / n;
  const cellH = res / n;

  const img = ctx.createImageData(res, res);
  for (let iz = 0; iz < n; iz++) {
    for (let ix = 0; ix < n; ix++) {
      const avgUtci = sampleSensorUtciAtCell(sensors, n, ix, iz);
      const [r, g, b] = utciToRgb(avgUtci);
      const py0 = Math.floor((n - 1 - iz) * cellH);
      const py1 = Math.floor((n - iz) * cellH);
      const px0 = Math.floor(ix * cellW);
      const px1 = Math.floor((ix + 1) * cellW);
      for (let py = py0; py < py1; py++) {
        for (let px = px0; px < px1; px++) {
          const i = (py * res + px) * 4;
          img.data[i] = r;
          img.data[i + 1] = g;
          img.data[i + 2] = b;
          img.data[i + 3] = 248;
        }
      }
    }
  }
  ctx.putImageData(img, 0, 0);
  if (sensorVisualNodes.planeMat?.map) sensorVisualNodes.planeMat.map.needsUpdate = true;

  sensors.forEach((sensor, idx) => {
    const dot = sensorVisualNodes.sensorDots[idx];
    const label = sensorVisualNodes.sensorLabels[idx];
    if (!dot || !label) return;
    const [r, g, b] = utciToRgb(sensor.avgUtci);
    dot.material.color.setRGB(r / 255, g / 255, b / 255);
    setSensorLabelText(
      label,
      `${Math.round(sensor.comfortPct)}%\n${formatSensorUtciLabel(sensor.avgUtci)}`,
    );
  });
  applyAnalysisVisualVisibility();
}

// Pergola Building Blocks
function buildPergolaGeometry() {
  // Clear any existing children of pergola group
  while(pergolaGroup.children.length > 0){
    pergolaGroup.remove(pergolaGroup.children[0]);
  }
  roofSlats = [];
  westFins = [];
  eastFins = [];
  northFins = [];
  southFins = [];
  structureMeshes = [];
  
  const w = state.pergola.width;
  const d = state.pergola.depth;
  const h = state.pergola.height;
  
  // Rotate whole pergola base
  pergolaGroup.rotation.y = state.pergola.rotation * Math.PI / 180;
  
  // 1. Deck Floor Base (wood-like neutral color)
  const deckHeight = 0.08;
  const deckGeo = new THREE.BoxGeometry(w + 1.0, deckHeight, d + 1.0);
  const deckMat = new THREE.MeshStandardMaterial({ color: 0xeae8e4, roughness: 0.8 });
  const deck = new THREE.Mesh(deckGeo, deckMat);
  deck.userData.editorSurface = 'footprint';
  deck.position.y = deckHeight / 2;
  deck.receiveShadow = true;
  deck.castShadow = true;
  addStructureMesh(deck);
  
  // 2. Pillars (4 posts at corners)
  const postSize = 0.12;
  const postGeo = new THREE.BoxGeometry(postSize, h, postSize);
  const postMat = new THREE.MeshStandardMaterial({ color: 0x222222, roughness: 0.5 });
  
  const offsetsX = [-(w - postSize)/2, (w - postSize)/2];
  const offsetsZ = [-(d - postSize)/2, (d - postSize)/2];
  
  for (let x of offsetsX) {
    for (let z of offsetsZ) {
      const post = new THREE.Mesh(postGeo, postMat);
      post.position.set(x, h/2 + deckHeight, z);
      post.castShadow = true;
      post.receiveShadow = true;
      addStructureMesh(post);
    }
  }
  
  // 3. Top Frame Beams (Front/Back & Side girders)
  const beamMat = new THREE.MeshStandardMaterial({ color: 0x222222, roughness: 0.5 });
  const girderSize = 0.14;
  
  // North-South Frame Beams (2 units)
  const girderNSGeo = new THREE.BoxGeometry(postSize, girderSize, d);
  for (let x of offsetsX) {
    const girder = new THREE.Mesh(girderNSGeo, beamMat);
    girder.position.set(x, h + deckHeight + girderSize/2, 0);
    girder.castShadow = true;
    girder.receiveShadow = true;
    addStructureMesh(girder);
  }
  
  // East-West Frame Beams (2 units)
  const girderEWGeo = new THREE.BoxGeometry(w, girderSize, postSize);
  for (let z of offsetsZ) {
    const girder = new THREE.Mesh(girderEWGeo, beamMat);
    girder.position.set(0, h + deckHeight + girderSize/2, z);
    girder.castShadow = true;
    girder.receiveShadow = true;
    addStructureMesh(girder);
  }
  
  // 4. Roof louvers — E-W slats (long axis X), spaced N-S, rotate about long axis (sawtooth in YZ)
  const slatThick = 0.015;
  const slatChord = bladeWidthForWall('roof');
  const slatLength = w - 0.1;
  
  const roofSlatGeo = new THREE.BoxGeometry(slatLength, slatThick, slatChord);
  const slatMat = new THREE.MeshStandardMaterial({ color: 0xfafafa, roughness: 0.6 });
  
  const roofCount = state.louverEnabled.roof ? state.louvers.roof.count : 0;
  if (roofCount > 1) {
    const startZ = -d / 2 + 0.1;
    const endZ = d / 2 - 0.1;
    const spacing = (endZ - startZ) / (roofCount - 1);
    
    for (let i = 0; i < roofCount; i++) {
      const slatAnchor = new THREE.Group();
      slatAnchor.position.set(0, h + deckHeight + girderSize + slatThick / 2, startZ + i * spacing);
      
      const slatMesh = new THREE.Mesh(roofSlatGeo, slatMat);
      slatMesh.rotation.x = state.louvers.roof.rotation * Math.PI / 180;
      slatMesh.castShadow = true;
      slatMesh.receiveShadow = true;
      slatAnchor.add(slatMesh);
      applyArchitecturalOutline(slatMesh);
      
      pergolaGroup.add(slatAnchor);
      roofSlats.push(slatAnchor);
    }
  }
  
  // 5. West Side Fins (Vertical fins, rotating vertically)
  const finThickness = 0.015;
  const finHeight = h - 0.2;
  const westCount = state.louverEnabled.west ? state.louvers.west.count : 0;
  const finMat = new THREE.MeshStandardMaterial({ color: 0xfafafa, roughness: 0.6 });
  
  if (westCount > 0) {
    const westFinGeo = new THREE.BoxGeometry(finThickness, finHeight, bladeWidthForWall('west'));
    const startZ = -d / 2 + 0.15;
    const endZ = d / 2 - 0.15;
    const spacing = westCount > 1 ? (endZ - startZ) / (westCount - 1) : 0;
    
    for (let i = 0; i < westCount; i++) {
      const finAnchor = new THREE.Group();
      finAnchor.position.set(-w / 2, finHeight / 2 + deckHeight + 0.1, startZ + i * spacing);
      
      const finMesh = new THREE.Mesh(westFinGeo, finMat);
      finMesh.castShadow = true;
      finMesh.receiveShadow = true;
      finAnchor.add(finMesh);
      applyArchitecturalOutline(finMesh);
      
      pergolaGroup.add(finAnchor);
      westFins.push(finAnchor);
    }
  }
  
  // 6. East Side Fins
  const eastCount = state.louverEnabled.east ? state.louvers.east.count : 0;
  if (eastCount > 0) {
    const eastFinGeo = new THREE.BoxGeometry(finThickness, finHeight, bladeWidthForWall('east'));
    const startZ = -d / 2 + 0.15;
    const endZ = d / 2 - 0.15;
    const spacing = eastCount > 1 ? (endZ - startZ) / (eastCount - 1) : 0;

    for (let i = 0; i < eastCount; i++) {
      const finAnchor = new THREE.Group();
      finAnchor.position.set(w / 2, finHeight / 2 + deckHeight + 0.1, startZ + i * spacing);

      const finMesh = new THREE.Mesh(eastFinGeo, finMat);
      finMesh.castShadow = true;
      finMesh.receiveShadow = true;
      finAnchor.add(finMesh);
      applyArchitecturalOutline(finMesh);

      pergolaGroup.add(finAnchor);
      eastFins.push(finAnchor);
    }
  }

  // 7. North Side Fins (+Z is south in scene; north wall at -Z)
  const northCount = state.louverEnabled.north ? state.louvers.north.count : 0;
  if (northCount > 0) {
    const northFinGeo = new THREE.BoxGeometry(bladeWidthForWall('north'), finHeight, finThickness);
    const startX = -w / 2 + 0.15;
    const endX = w / 2 - 0.15;
    const spacing = northCount > 1 ? (endX - startX) / (northCount - 1) : 0;

    for (let i = 0; i < northCount; i++) {
      const finAnchor = new THREE.Group();
      finAnchor.position.set(startX + i * spacing, finHeight / 2 + deckHeight + 0.1, -d / 2);

      const finMesh = new THREE.Mesh(northFinGeo, finMat);
      finMesh.castShadow = true;
      finMesh.receiveShadow = true;
      finAnchor.add(finMesh);
      applyArchitecturalOutline(finMesh);

      pergolaGroup.add(finAnchor);
      northFins.push(finAnchor);
    }
  }

  // 8. South Side Fins
  const southCount = state.louverEnabled.south ? state.louvers.south.count : 0;
  if (southCount > 0) {
    const southFinGeo = new THREE.BoxGeometry(bladeWidthForWall('south'), finHeight, finThickness);
    const startX = -w / 2 + 0.15;
    const endX = w / 2 - 0.15;
    const spacing = southCount > 1 ? (endX - startX) / (southCount - 1) : 0;

    for (let i = 0; i < southCount; i++) {
      const finAnchor = new THREE.Group();
      finAnchor.position.set(startX + i * spacing, finHeight / 2 + deckHeight + 0.1, d / 2);

      const finMesh = new THREE.Mesh(southFinGeo, finMat);
      finMesh.castShadow = true;
      finMesh.receiveShadow = true;
      finAnchor.add(finMesh);
      applyArchitecturalOutline(finMesh);

      pergolaGroup.add(finAnchor);
      southFins.push(finAnchor);
    }
  }

  // 9. People on patio (scale reference)
  const personA = buildSimplePerson({
    x: -0.45,
    z: 0.35,
    rotationY: Math.PI * 0.15,
    deckHeight,
    shirtHex: 0x4a6fa5,
    pantsHex: 0x2d3748,
  });
  const personB = buildSimplePerson({
    x: 0.5,
    z: 0.2,
    rotationY: -Math.PI * 0.35,
    deckHeight,
    shirtHex: 0xc0564a,
    pantsHex: 0x1a202c,
  });
  addStructureMesh(personA);
  addStructureMesh(personB);

  buildAnalysisPlaneVisual();
  buildShadeImpactVisuals();

  // Update rotations in 3D scene from state variables
  updateLouverRotations3D();
  applyStructureVisibility();
}

function applyStructureVisibility() {
  const opacity = state.structureHidden ? 0 : state.structureOpacity;
  for (const root of structureMeshes) {
    applyStructureOpacityToObject(root, opacity);
  }
  ensureLouversFullyVisible();
}

function updateLouverRotations3D() {
  const rRot = state.louvers.roof.rotation * Math.PI / 180;
  const wRot = state.louvers.west.rotation * Math.PI / 180;
  const eRot = state.louvers.east.rotation * Math.PI / 180;
  const nRot = state.louvers.north.rotation * Math.PI / 180;
  const sRot = state.louvers.south.rotation * Math.PI / 180;

  roofSlats.forEach(slat => {
    const mesh = slat.children[0];
    if (mesh) {
      mesh.rotation.x = rRot;
    }
  });

  westFins.forEach(fin => { fin.rotation.y = wRot; });
  eastFins.forEach(fin => { fin.rotation.y = eRot; });
  northFins.forEach(fin => { fin.rotation.y = nRot; });
  southFins.forEach(fin => { fin.rotation.y = sRot; });
  notifyShadingUpdate();
}

// ==========================================
// 4. SOLAR POSITION AND LIGHT RIG
// ==========================================
function updateSolarPosition() {
  if (!state.weather || !sunSphere || !sunLight) return;
  
  const date = state.selectedDate;
  const meta = state.weather.metadata;
  
  // Calculate sun angles
  const sunPos = SunCalc.getPosition(date, meta.lat, meta.lng);
  const altRad = sunPos.altitude;
  const azRad = sunPos.azimuth;
  
  const altDeg = altRad * 180 / Math.PI;
  const azDeg = (azRad * 180 / Math.PI + 180) % 360; // 0=N, 90=E, 180=S, 270=W
  
  // Update HUD text indicators
  document.getElementById('sun-el-val').innerText = `${altDeg.toFixed(1)}\u00B0`;
  document.getElementById('sun-az-val').innerText = `${azDeg.toFixed(1)}\u00B0`;
  
  // Update weather readouts corresponding to the selected date/hour
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hour = date.getHours();
  
  // Find matching row in EPW database
  const hourRow = state.weather.data.find(r => r.month === month && r.day === day && r.hour === hour);

  const x = sunDistance * Math.cos(altRad) * Math.sin(-azRad);
  const z = sunDistance * Math.cos(altRad) * Math.cos(-azRad);
  const y = sunDistance * Math.sin(altRad);

  sunSphere.position.set(x, y, z);

  if (altDeg > 0) {
    sunSphere.visible = true;
    sunLight.position.set(x, y, z);
    sunLight.intensity = Math.min(1.0, altRad * 2);
    sunLight.castShadow = renderer.shadowMap.enabled;
  } else {
    sunSphere.visible = false;
    sunLight.intensity = 0.0;
    sunLight.castShadow = false;
  }

  scene.background.setHex(0xffffff);

  if (hourRow) {
    const sunVector = altDeg > 0
      ? {
          x: Math.cos(altRad) * Math.sin(-azRad),
          z: Math.cos(altRad) * Math.cos(-azRad),
          y: Math.sin(altRad),
        }
      : null;

    let utciVal = null;
    if (sunVector && state.sensorGrid.length) {
      let sum = 0;
      let n = 0;
      for (const sensor of state.sensorGrid) {
        const trans = computePointSolarTransmission(sunVector, sensor.x, sensor.z);
        const u = computeSensorUtci(hourRow, trans, sensor.x, sensor.z, state.pergola, state.louvers);
        if (u !== null) {
          sum += u;
          n++;
        }
      }
      utciVal = n > 0 ? sum / n : null;
    } else if (sunVector) {
      const sensors = buildSensorGrid();
      let sum = 0;
      let n = 0;
      for (const sensor of sensors) {
        const trans = computePointSolarTransmission(sunVector, sensor.x, sensor.z);
        const u = computeSensorUtci(hourRow, trans, sensor.x, sensor.z, state.pergola, state.louvers);
        if (u !== null) {
          sum += u;
          n++;
        }
      }
      utciVal = n > 0 ? sum / n : null;
    } else {
      utciVal = computeHourUTCI(hourRow, 1);
    }

    document.getElementById('weather-temp-val').innerText = formatTemp(hourRow.dryBulbTemperature);
    document.getElementById('weather-utci-val').innerText = utciVal !== null ? formatTemp(utciVal) : '--';
    document.getElementById('weather-rad-val').innerText = formatRadiation(hourRow.globalHorizontalRadiation);
    document.getElementById('weather-wind-val').innerText = formatWindSpeed(hourRow.windSpeed);
  } else {
    document.getElementById('weather-temp-val').innerText = '--';
    document.getElementById('weather-utci-val').innerText = '--';
    document.getElementById('weather-rad-val').innerText = '--';
    document.getElementById('weather-wind-val').innerText = '--';
  }

  drawSunPathRibbon(meta.lat, meta.lng, date);
}

// Draws the path of the sun in the sky in 3D for the selected day
function drawSunPathRibbon(lat, lng, selectedDate) {
  const points = [];
  const year = selectedDate.getFullYear();
  const month = selectedDate.getMonth();
  const day = selectedDate.getDate();
  
  // Compute sun positions for every 15 minutes of the selected day
  for (let h = 0; h < 24; h++) {
    for (let m = 0; m < 60; m += 15) {
      const d = new Date(year, month, day, h, m);
      const sunPos = SunCalc.getPosition(d, lat, lng);
      
      // Only draw above the horizon
      if (sunPos.altitude >= 0) {
        const x = sunDistance * Math.cos(sunPos.altitude) * Math.sin(-sunPos.azimuth);
        const z = sunDistance * Math.cos(sunPos.altitude) * Math.cos(-sunPos.azimuth);
        const y = sunDistance * Math.sin(sunPos.altitude);
        points.push(new THREE.Vector3(x, y, z));
      }
    }
  }
  
  // Update geometry
  if (points.length > 0) {
    sunPathLine.geometry.setFromPoints(points);
    sunPathLine.computeLineDistances(); // necessary for dashed lines
    sunPathLine.visible = true;
  } else {
    sunPathLine.visible = false;
  }
}

// ==========================================
// 5. HEURISTIC COMFORT SOLVER (THE ALGORITHM)
// ==========================================

// Evaluates the blocking factor of a set of louvers (fins or slats) for a given sun vector.
// Louver properties:
// - normal: vector perpendicular to louver plane (e.g., Roof = [0,1,0], West = [-1,0,0], East = [1,0,0])
// - bladeDirection: orientation of louver slats length (e.g., North-South = [0,0,1], East-West = [1,0,0])
// - rotationAngle: blade rotation in degrees (-90 to 90) relative to flat orientation.
// - width: width of each louver blade (~0.18m)
// - spacing: distance between louver blade centerlines (~0.22m)
function getLouverTransmission(sunVector, normal, bladeDirection, rotationAngle, width, spacing) {
  // Geometric louver array model for the whole patio footprint (not a single center ray).
  // If count is 0 or spacing is huge, transmission is 100%
  if (spacing <= 0) return 1.0;
  
  // Project sun vector onto louver cross-section plane (perpendicular to blade direction)
  // For roof slats running North-South, the cross section is in XY plane (E-W, Up)
  // Compute normal and lateral components of sun vector in cross section plane
  let sunProjNormal, sunProjLateral;
  
  if (normal[1] === 1) { // Roof — slats run E-W, cross-section in YZ (N-S sun)
    sunProjNormal = sunVector.y;
    sunProjLateral = sunVector.z;
  } else if (Math.abs(normal[0]) === 1) { // West or East Wall
    sunProjNormal = Math.abs(sunVector.x);
    sunProjLateral = sunVector.z;
  } else if (Math.abs(normal[2]) === 1) { // North or South Wall
    sunProjNormal = Math.abs(sunVector.z);
    sunProjLateral = sunVector.x;
  } else {
    return 1.0;
  }
  
  // Sun angle of incidence relative to panel surface normal
  if (sunProjNormal <= 0.05) return 0.0; // Sun is behind panel or grazing, blocked
  
  const phi = Math.atan2(sunProjNormal, sunProjLateral); // Sun angle relative to panel plane (0 to PI)
  const theta = rotationAngle * Math.PI / 180; // Slat rotation relative to panel plane (usually flat = 0)
  
  // Slat normal direction relative to panel plane normal
  const relativeAngle = phi - theta;
  
  // Projected shadow width of a single slat onto the louver plane
  const projectedSlatShadow = width * Math.abs(Math.sin(relativeAngle));
  
  // Effective spacing projected in sun ray direction
  const shadowRatio = projectedSlatShadow / (spacing * Math.sin(phi));
  
  // Slat thickness blocking factor (~10% default shadow from supports)
  const baseBlock = 0.08;
  
  // Slat transmission fraction
  const transmission = Math.max(0.0, 1.0 - shadowRatio) * (1.0 - baseBlock);
  return transmission;
}

/** Vertical fins only — used for cold-sun admission KPI (roof handled separately). */
function computeVerticalSolarTransmission(sunVector, louvers = state.louvers, pergola = state.pergola) {
  const en = state.louverEnabled;
  let t = 1.0;

  if (en.west && louvers.west.count > 0) {
    t *= getLouverTransmission(
      sunVector, [-1, 0, 0], [0, 1, 0], louvers.west.rotation, bladeWidthForWall('west', louvers),
      pergola.depth / Math.max(louvers.west.count, 1),
    );
  }
  if (en.east && louvers.east.count > 0) {
    t *= getLouverTransmission(
      sunVector, [1, 0, 0], [0, 1, 0], louvers.east.rotation, bladeWidthForWall('east', louvers),
      pergola.depth / Math.max(louvers.east.count, 1),
    );
  }
  if (en.north && louvers.north.count > 0) {
    t *= getLouverTransmission(
      sunVector, [0, 0, -1], [0, 1, 0], louvers.north.rotation, bladeWidthForWall('north', louvers),
      pergola.width / Math.max(louvers.north.count, 1),
    );
  }
  if (en.south && louvers.south.count > 0) {
    t *= getLouverTransmission(
      sunVector, [0, 0, 1], [0, 1, 0], louvers.south.rotation, bladeWidthForWall('south', louvers),
      pergola.width / Math.max(louvers.south.count, 1),
    );
  }
  return t;
}

function wallSunFacing(wall, sunVector) {
  if (wall === 'west') return Math.max(0, -sunVector.x);
  if (wall === 'east') return Math.max(0, sunVector.x);
  if (wall === 'north') return Math.max(0, -sunVector.z);
  if (wall === 'south') return Math.max(0, sunVector.z);
  return 0;
}

/**
 * Direct-beam visibility at one sensor on the analysis plane.
 * Fully per-sensor: roof ray + slat phase at hit point, wall fin phase at sensor
 * coordinate, distance falloff from each sun-facing wall, per-surface blade width.
 */
function computePointSolarTransmission(sunVector, x, z, louvers = state.louvers, pergola = state.pergola, solidBlocker = null) {
  if (sunVector.y <= 0.02) return 0;

  const en = state.louverEnabled;
  const yP = analysisPlaneY();
  const roofY = getRoofPlaneY(pergola);
  const roofW = bladeWidthForWall('roof', louvers);
  const w = pergola.width;
  const d = pergola.depth;

  if (Math.abs(x) > w / 2 + 0.01 || Math.abs(z) > d / 2 + 0.01) return 1;

  let skyVisible = 1;

  if (en.roof && louvers.roof.count > 1 && yP < roofY) {
    const tHit = (roofY - yP) / sunVector.y;
    if (tHit > 0) {
      const zAtRoof = z + tHit * sunVector.z;
      const spacing = spacingFromCount('roof', louvers.roof.count, pergola);
      const startZ = -d / 2 + 0.1;
      const rel = zAtRoof - startZ;
      const phaseOffset = ((rel % spacing) + spacing) % spacing - spacing / 2;
      const svPhase = {
        x: sunVector.x,
        y: sunVector.y,
        z: sunVector.z + (phaseOffset / Math.max(spacing, 0.01)) * 0.12,
      };
      skyVisible *= getLouverTransmission(
        svPhase, [0, 1, 0], [1, 0, 0], louvers.roof.rotation, roofW, spacing,
      );
    }
  }

  if (skyVisible <= 0.001) return 0;

  const walls = [
    ['west', [-1, 0, 0], -w / 2, louvers.west, d, x],
    ['east', [1, 0, 0], w / 2, louvers.east, d, x],
    ['north', [0, 0, -1], -d / 2, louvers.north, w, z],
    ['south', [0, 0, 1], d / 2, louvers.south, w, z],
  ];

  for (const [wall, normal, wallPos, lv, span, coord] of walls) {
    if (!en[wall] || lv.count <= 0) continue;
    const facing = wallSunFacing(wall, sunVector);
    if (facing <= 0.03) continue;

    const inward = wall === 'west' || wall === 'north'
      ? coord - wallPos
      : wallPos - coord;
    if (inward < 0) continue;

    const spacing = span / Math.max(lv.count, 1);
    const wallSv = sunVectorWithFinPhase(sunVector, wall, coord, span, lv.count);
    const wallT = getLouverTransmission(
      wallSv, normal, [0, 1, 0], lv.rotation, bladeWidthForWall(wall, louvers), spacing,
    );
    const falloff = span * 0.5;
    const influence = Math.min(1, facing * Math.exp(-Math.max(0, inward) / falloff));
    skyVisible *= 1 - influence * (1 - wallT);
  }

  if (solidBlocker) {
    const extra = solidBlockerSunBlock(sunVector, x, z, solidBlocker, pergola);
    skyVisible *= 1 - extra;
  }

  return Math.max(0, Math.min(1, skyVisible));
}

/** Average direct-beam transmission over the analysis-plane sensor grid. */
function computeGridSolarTransmission(sunVector, louvers = state.louvers, pergola = state.pergola) {
  const sensors = state.sensorGrid.length ? state.sensorGrid : buildSensorGrid(pergola);
  let sum = 0;
  for (const s of sensors) {
    sum += computePointSolarTransmission(sunVector, s.x, s.z, louvers, pergola);
  }
  return sum / Math.max(sensors.length, 1);
}

function computeNetSolarTransmission(sunVector, louvers = state.louvers, pergola = state.pergola) {
  return computeGridSolarTransmission(sunVector, louvers, pergola);
}

const COMFORT_SHADING_EVENT = 'comfort-shading-update';

/** Hourly solar transmission (0–1) from current louver geometry — feeds Climate Canvas charts. */
function buildSolarTransmissionMap() {
  if (!state.weather) return {};
  const map = {};
  const lat = state.weather.metadata.lat;
  const lng = state.weather.metadata.lng;
  const daysInMonth = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  for (let m = 0; m < 12; m++) {
    for (let d = 1; d <= daysInMonth[m]; d++) {
      for (let h = 0; h < 24; h++) {
        const key = `${m + 1}-${d}-${h}`;
        const date = new Date(2026, m, d, h, 0);
        const sunPos = SunCalc.getPosition(date, lat, lng);
        if (sunPos.altitude <= 0.05) {
          map[key] = 1;
          continue;
        }
        const sunVector = {
          x: Math.cos(sunPos.altitude) * Math.sin(-sunPos.azimuth),
          z: Math.cos(sunPos.altitude) * Math.cos(-sunPos.azimuth),
          y: Math.sin(sunPos.altitude),
        };
        map[key] = computeNetSolarTransmission(sunVector);
      }
    }
  }
  return map;
}

function notifyShadingUpdate() {
  window.dispatchEvent(
    new CustomEvent(COMFORT_SHADING_EVENT, {
      detail: { transmissionByKey: buildSolarTransmissionMap() },
    }),
  );
}

function notifyWeatherLoaded() {
  window.dispatchEvent(new Event('comfort-weather-loaded'));
}

// Computes comfort score from per-sensor UTCI across occupied daylight hours
function calculateComfortKPIs(options = {}) {
  if (!state.weather) return;

  const gen = ++comfortCalcGeneration;
  const occupiedHours = buildDaylightHourCache();
  const estMs = estimateSensorCalcMs(occupiedHours);
  const showProgress = options.showProgress ?? estMs > 2500;

  if (showProgress) {
    showLoader(`Calculating UTCI at ${state.analysisGridDensity}\u00D7${state.analysisGridDensity} sensors (${formatEstimateMs(estMs)})…`);
    updateLoaderProgress(0, null, '0% — per-sensor solar, wind, and UTCI');
  }

  const run = async () => {
    const result = await evaluateSensorGridComfortAsync(
      state.louvers,
      occupiedHours,
      state.pergola,
      pct => {
        if (gen !== comfortCalcGeneration) return;
        if (showProgress) {
          updateLoaderProgress(
            pct,
            `Calculating UTCI at ${state.analysisGridDensity}\u00D7${state.analysisGridDensity} sensors…`,
            `${Math.round(pct * 100)}% complete`,
          );
        }
      },
      () => gen !== comfortCalcGeneration,
    );

    if (gen !== comfortCalcGeneration || !result) return;
    applyComfortResults(result);
    if (showProgress) hideLoader();
  };

  run();
}

function evaluateComfortForLouvers(louvers, occupiedHours) {
  return evaluateSensorGridComfortSync(louvers, occupiedHours, state.pergola).overall;
}

function buildDaylightHourCache() {
  const weatherData = state.weather.data;
  const lat = state.weather.metadata.lat;
  const lng = state.weather.metadata.lng;
  const daysInMonth = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  const daylightHours = [];

  for (let m = 0; m < 12; m++) {
    for (let d = 1; d <= daysInMonth[m]; d++) {
      for (let h = 0; h < 24; h++) {
        const row = weatherData.find(r => r.month === m + 1 && r.day === d && r.hour === h);
        if (!row || !rowInOccupiedTime(row)) continue;
        const date = new Date(2026, m, d, h, 0);
        const sunPos = SunCalc.getPosition(date, lat, lng);
        if (sunPos.altitude <= 0.05) continue;
        daylightHours.push({
          row,
          rad: row.directNormalRadiation ?? 0,
          sunVector: {
            x: Math.cos(sunPos.altitude) * Math.sin(-sunPos.azimuth),
            z: Math.cos(sunPos.altitude) * Math.cos(-sunPos.azimuth),
            y: Math.sin(sunPos.altitude),
          },
        });
      }
    }
  }
  return daylightHours;
}

function cloneLouvers(louvers) {
  return {
    roof: { ...louvers.roof },
    west: { ...louvers.west },
    east: { ...louvers.east },
    north: { ...louvers.north },
    south: { ...louvers.south },
  };
}

function countCandidatesForWall(wallKey, spacingFixed) {
  if (!state.louverEnabled[wallKey]) return [0];
  const cur = state.louvers[wallKey].count;
  if (spacingFixed) return [cur];
  const candidates = new Set([cur]);
  if (wallKey === 'roof') {
    for (let c = 8; c <= 24; c += 2) candidates.add(c);
  } else {
    candidates.add(0);
    for (let c = 4; c <= 20; c += 4) candidates.add(c);
  }
  return Array.from(candidates).sort((a, b) => a - b);
}

function widthCandidatesForWall(wallKey, widthFixed, louvers = state.louvers) {
  if (widthFixed) return [bladeWidthForWall(wallKey, louvers)];
  if (wallKey === 'roof') return [0.12, 0.15, 0.18, 0.22, 0.26];
  return [0.10, 0.13, 0.15, 0.18, 0.22, 0.26];
}

const OPT_ANGLE_COARSE = [-75, -35, 0, 35, 75];
const OPT_ANGLE_FINE = [-75, -55, -35, -15, 0, 15, 35, 55, 75];

function snapToNearestCandidate(value, candidates) {
  return candidates.reduce((best, c) => (
    Math.abs(c - value) < Math.abs(best - value) ? c : best
  ), candidates[0]);
}

/** Use EPW sun, wind, and temperature to rank surfaces and seed a starting configuration. */
function buildClimateOptimizationPlan(daylightHours) {
  const exposure = { roof: 0, west: 0, east: 0, north: 0, south: 0 };
  const windExposure = { west: 0, east: 0, north: 0, south: 0 };
  let hotWeight = 0;
  let coldWeight = 0;

  for (const hour of daylightHours) {
    const { row, sunVector, rad } = hour;
    const ghi = row.globalHorizontalRadiation ?? rad ?? 0;
    if (sunVector.y > 0.02) exposure.roof += ghi * sunVector.y;
    exposure.west += ghi * wallSunFacing('west', sunVector);
    exposure.east += ghi * wallSunFacing('east', sunVector);
    exposure.north += ghi * wallSunFacing('north', sunVector);
    exposure.south += ghi * wallSunFacing('south', sunVector);

    const ta = row.dryBulbTemperature;
    if (ta != null && !Number.isNaN(ta)) {
      const utciNom = calcUTCI(ta, ta, row.windSpeed ?? 1, row.relativeHumidity ?? 50);
      if (utciNom > UTCI_HOT_C) hotWeight += ghi;
      else if (utciNom < UTCI_COMFORT_LOW_C) coldWeight += ghi;
    }

    const wf = windSourceUnitVector(row.windDirection);
    const ws = row.windSpeed ?? 1;
    if (wf) {
      if (wf.x < -0.15) windExposure.west += ws;
      if (wf.x > 0.15) windExposure.east += ws;
      if (wf.z < -0.15) windExposure.north += ws;
      if (wf.z > 0.15) windExposure.south += ws;
    }
  }

  const climateMode = hotWeight > coldWeight * 1.4
    ? 'hot'
    : coldWeight > hotWeight * 1.4
      ? 'cold'
      : 'mixed';

  const seed = cloneLouvers(state.louvers);
  const maxExp = Math.max(...Object.values(exposure), 1);
  const maxWind = Math.max(...Object.values(windExposure), 1);

  for (const wall of ['roof', 'west', 'east', 'north', 'south']) {
    if (!state.louverEnabled[wall]) continue;
    const ratio = exposure[wall] / maxExp;
    const countOpts = countCandidatesForWall(wall, false);
    let target;
    if (wall === 'roof') {
      target = ratio > 0.65 ? 20 : ratio > 0.4 ? 16 : 12;
    } else {
      const windRatio = windExposure[wall] / maxWind;
      target = ratio > 0.55 || windRatio > 0.55 ? 12 : ratio > 0.3 || windRatio > 0.35 ? 8 : 4;
      if (climateMode === 'cold') target = Math.max(0, Math.floor(target * 0.55));
    }
    seed[wall].count = snapToNearestCandidate(target, countOpts);
    if (climateMode === 'hot' && wall === 'roof') {
      seed[wall].width = snapToNearestCandidate(0.18, widthCandidatesForWall('roof', false, seed));
    }
  }

  const wallOrder = ['roof', 'west', 'east', 'north', 'south']
    .filter(w => state.louverEnabled[w])
    .sort((a, b) => exposure[b] - exposure[a]);

  const topWall = wallOrder[0] ?? 'roof';
  const summary = climateMode === 'hot'
    ? `Hot climate — prioritizing ${topWall} shading first`
    : climateMode === 'cold'
      ? `Cold climate — lighter fins, prioritizing ${topWall}`
      : `Mixed climate — balancing ${topWall} solar and wind exposure`;

  return { seed, wallOrder, climateMode, exposure, summary };
}

function countOptimizationTrials(wallOrder, passes, useCoarseAngles) {
  let total = 0;
  const angleSets = useCoarseAngles ? [OPT_ANGLE_COARSE, OPT_ANGLE_FINE] : [OPT_ANGLE_FINE, OPT_ANGLE_FINE];
  for (let p = 0; p < passes; p++) {
    const angles = angleSets[Math.min(p, angleSets.length - 1)];
    for (const wall of wallOrder) {
      if (!state.louverEnabled[wall]) continue;
      const countOpts = countCandidatesForWall(wall, state.louverFix[wall].spacing);
      const angleOpts = state.louverFix[wall].rotation ? 1 : angles.length;
      const widthOpts = widthCandidatesForWall(wall, state.louverFix[wall].width).length;
      let combos = countOpts.length * angleOpts * widthOpts;
      if (wall !== 'roof') {
        combos -= countOpts.filter(c => c === 0).length * Math.max(0, angleOpts - 1);
      }
      total += combos;
    }
  }
  return Math.max(total, 1);
}

function formatLouversSummary(best) {
  const fmt = (wall, label) => {
    const w = best[wall];
    return `${label}: ${w.count} @ ${w.rotation}\u00B0, ${formatLength(w.width)} wide`;
  };
  return [
    fmt('roof', 'Roof'),
    `${fmt('west', 'West')}  ${fmt('east', 'East')}`,
    `${fmt('north', 'North')}  ${fmt('south', 'South')}`,
  ].join('\n');
}

function applyLouversToUI(louvers) {
  state.louvers = cloneLouvers(louvers);
  updateSurfaceChips();
  if (state.editorWall) syncSurfaceEditorFromState();
  buildPergolaGeometry();
  calculateComfortKPIs();
  updateSolarPosition();
}

/**
 * Climate-informed coordinate descent: EPW analysis seeds the start config and wall order,
 * then each enabled surface is refined (spacing, rotation, blade width) over two passes.
 */
async function runComfortOptimization() {
  if (!state.weather) return;

  const startOptTime = performance.now();
  const daylightHours = buildDaylightHourCache();
  const plan = buildClimateOptimizationPlan(daylightHours);
  const passes = 2;
  const totalTrials = countOptimizationTrials(plan.wallOrder, passes, true);
  const estPerEval = estimateSensorCalcMs(daylightHours);

  showLoader('Analyzing climate and preparing optimization…');
  updateLoaderProgress(0, 'Analyzing climate…', plan.summary);

  await new Promise(resolve => setTimeout(resolve, 0));

  let best = cloneLouvers(state.louvers);
  let bestScore = evaluateComfortForLouvers(best, daylightHours);

  const seedScore = evaluateComfortForLouvers(plan.seed, daylightHours);
  if (seedScore > bestScore) {
    best = cloneLouvers(plan.seed);
    bestScore = seedScore;
  }

  let combos = 0;
  const angleSets = [OPT_ANGLE_COARSE, OPT_ANGLE_FINE];
  const yieldUi = () => new Promise(resolve => setTimeout(resolve, 0));

  for (let pass = 0; pass < passes; pass++) {
    const angleOptions = angleSets[pass];
    for (const wall of plan.wallOrder) {
      if (!state.louverEnabled[wall]) continue;
      const spacingFixed = state.louverFix[wall].spacing;
      const rotFixed = state.louverFix[wall].rotation;
      const widthFixed = state.louverFix[wall].width;
      const countOpts = countCandidatesForWall(wall, spacingFixed);
      const angleOpts = rotFixed ? [best[wall].rotation] : angleOptions;
      const widthOpts = widthCandidatesForWall(wall, widthFixed, best);

      let localBestCount = best[wall].count;
      let localBestAngle = best[wall].rotation;
      let localBestWidth = best[wall].width;
      let localBestScore = bestScore;

      for (const count of countOpts) {
        for (const angle of angleOpts) {
          for (const width of widthOpts) {
            if (wall !== 'roof' && count === 0 && angle !== 0) continue;
            const trial = cloneLouvers(best);
            trial[wall] = { ...trial[wall], count, rotation: angle, width };
            combos++;
            const score = evaluateComfortForLouvers(trial, daylightHours);
            if (score > localBestScore) {
              localBestScore = score;
              localBestCount = count;
              localBestAngle = angle;
              localBestWidth = width;
            }
            if (combos % 2 === 0) {
              updateLoaderProgress(
                combos / totalTrials,
                `Optimizing ${wall} (pass ${pass + 1}/${passes})… best ${localBestScore.toFixed(0)}%`,
                `${combos} / ~${totalTrials} configs · ~${formatEstimateMs(estPerEval)} each`,
              );
              await yieldUi();
            }
          }
        }
      }

      best[wall].count = localBestCount;
      best[wall].rotation = localBestAngle;
      best[wall].width = localBestWidth;
      bestScore = localBestScore;
    }
  }

  updateLoaderProgress(1, 'Applying best configuration…', `${combos} configurations evaluated`);
  await yieldUi();

  applyLouversToUI(best);
  hideLoader();
  const duration = (performance.now() - startOptTime).toFixed(0);
  const occ = state.occupiedTime;
  alert(
    `Optimization done in ${(duration / 1000).toFixed(1)}s (${combos} configurations).\n` +
      `${plan.summary}\n` +
      `Scored on occupied hours: months ${occ.startMonth}\u2013${occ.endMonth}, hours ${occ.startHour}\u2013${occ.endHour}.\n` +
      `Each config: full per-sensor UTCI at ${state.analysisGridDensity}\u00D7${state.analysisGridDensity} grid.\n\n` +
      formatLouversSummary(best),
  );
}

// ==========================================
// 6. UI INTERACTION LISTENERS & TIME CONTROL
// ==========================================
function updateSurfaceChips() {
  const walls = ['roof', 'west', 'east', 'north', 'south'];
  for (const w of walls) {
    const chip = document.querySelector(`.surface-chip[data-surface="${w}"]`);
    if (!chip) continue;
    const on = state.louverEnabled[w];
    chip.classList.toggle('is-on', on);
    chip.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
}

const SURFACE_LABELS = {
  roof: 'Roof slats',
  west: 'West fins',
  east: 'East fins',
  north: 'North fins',
  south: 'South fins',
};

function closeAllEditors() {
  state.editorWall = null;
  const se = document.getElementById('surface-editor');
  const fe = document.getElementById('footprint-editor');
  if (se) se.hidden = true;
  if (fe) fe.hidden = true;
  document.querySelectorAll('.surface-chip.is-active').forEach(el => el.classList.remove('is-active'));
}

function openFootprintEditor() {
  closeAllEditors();
  const fe = document.getElementById('footprint-editor');
  if (!fe) return;
  document.querySelector('.surface-chip-footprint')?.classList.add('is-active');
  updateFootprintSlidersFromState();
  fe.hidden = false;
}

function syncSurfaceEditorFromState() {
  const wall = state.editorWall;
  if (!wall) return;
  const louvers = state.louvers[wall];
  const isRoof = wall === 'roof';
  const spacingSlider = document.getElementById('popup-spacing');
  const widthSlider = document.getElementById('popup-width');
  if (!spacingSlider || !widthSlider) return;

  document.getElementById('popup-surface-enabled').checked = state.louverEnabled[wall];

  const spacingM = spacingFromCount(wall, louvers.count);
  const spRange = spacingSliderRange();
  spacingSlider.min = String(spRange.min);
  spacingSlider.max = String(spRange.max);
  spacingSlider.step = String(spRange.step);
  spacingSlider.value = lengthSliderFromMeters(spacingM).toFixed(state.unitSystem === 'imperial' ? 2 : 2);
  document.getElementById('popup-spacing-val').innerText = formatLength(spacingM);
  document.getElementById('popup-spacing-val').value = formatLength(spacingM);

  document.getElementById('popup-rotation').value = louvers.rotation;
  const rotVal = formatRotation(louvers.rotation);
  document.getElementById('popup-rotation-val').innerText = rotVal;
  document.getElementById('popup-rotation-val').value = rotVal;
  document.getElementById('popup-spacing-fixed').checked = state.louverFix[wall].spacing;
  document.getElementById('popup-rotation-fixed').checked = state.louverFix[wall].rotation;

  const widthM = louvers.width ?? (isRoof ? 0.18 : 0.15);
  const bladeRange = lengthSliderRange(true);
  widthSlider.min = String(bladeRange.min);
  widthSlider.max = String(bladeRange.max);
  widthSlider.step = String(bladeRange.step);
  widthSlider.value = lengthSliderFromMeters(widthM).toFixed(2);
  const widthLabel = formatLength(widthM);
  document.getElementById('popup-width-val').innerText = widthLabel;
  document.getElementById('popup-width-val').value = widthLabel;
  document.getElementById('popup-width-fixed').checked = state.louverFix[wall].width;

  const fields = document.getElementById('popup-surface-fields');
  if (fields) fields.style.opacity = state.louverEnabled[wall] ? '1' : '0.45';

  updateSliderValueBadge('popup-spacing', 'popup-spacing-val', () => formatLength(spacingM));
  updateSliderValueBadge('popup-width', 'popup-width-val', () => formatLength(widthM));
  updateSliderValueBadge('popup-rotation', 'popup-rotation-val', v => formatRotation(v));
}

function updateSliderValueBadge(sliderId, badgeId, formatter) {
  const slider = document.getElementById(sliderId);
  const badge = document.getElementById(badgeId);
  if (!slider || !badge) return;
  const pct = (parseFloat(slider.value) - parseFloat(slider.min)) / (parseFloat(slider.max) - parseFloat(slider.min));
  badge.style.left = `${Math.max(8, Math.min(92, pct * 100))}%`;
  const text = formatter(parseFloat(slider.value));
  badge.innerText = text;
  badge.value = text;
}

function openSurfaceEditor(wall) {
  closeAllEditors();
  state.editorWall = wall;
  const popup = document.getElementById('surface-editor');
  const title = document.getElementById('surface-editor-title');
  if (!popup || !title) return;
  title.innerText = SURFACE_LABELS[wall] || wall;
  document.querySelector(`.surface-chip[data-surface="${wall}"]`)?.classList.add('is-active');
  syncSurfaceEditorFromState();
  popup.hidden = false;
}

function applySurfaceEditorToState() {
  const wall = state.editorWall;
  if (!wall) return;
  const enabled = document.getElementById('popup-surface-enabled').checked;
  state.louverEnabled[wall] = enabled;
  const spacingM = metersFromLengthSlider(parseFloat(document.getElementById('popup-spacing').value));
  state.louvers[wall].count = countFromSpacing(wall, spacingM);
  state.louvers[wall].rotation = parseInt(document.getElementById('popup-rotation').value, 10);
  state.louverFix[wall].spacing = document.getElementById('popup-spacing-fixed').checked;
  state.louverFix[wall].rotation = document.getElementById('popup-rotation-fixed').checked;
  state.louverFix[wall].width = document.getElementById('popup-width-fixed').checked;
  const widthM = metersFromLengthSlider(parseFloat(document.getElementById('popup-width').value));
  state.louvers[wall].width = widthM;
  updateSurfaceChips();
  buildPergolaGeometry();
  markComfortStale();
  updateSolarPosition();
}

function wireSurfaceEditor() {
  document.querySelectorAll('.surface-chip[data-surface]').forEach(chip => {
    chip.addEventListener('click', () => {
      const surface = chip.dataset.surface;
      if (surface === 'footprint') {
        openFootprintEditor();
        return;
      }
      if (state.editorWall === surface && !document.getElementById('surface-editor').hidden) {
        closeAllEditors();
        return;
      }
      openSurfaceEditor(surface);
    });
  });

  document.getElementById('surface-editor-close')?.addEventListener('click', closeAllEditors);
  document.getElementById('footprint-editor-close')?.addEventListener('click', closeAllEditors);

  const onPopupInput = () => {
    if (state.editorWall) applySurfaceEditorToState();
    syncSurfaceEditorFromState();
    const wall = state.editorWall;
    if (!wall) return;
    const spacingM = spacingFromCount(wall, state.louvers[wall].count);
    updateSliderValueBadge('popup-spacing', 'popup-spacing-val', () => formatLength(spacingM));
    const isRoof = wall === 'roof';
    const widthM = louvers.width ?? (isRoof ? 0.18 : 0.15);
    updateSliderValueBadge('popup-width', 'popup-width-val', () => formatLength(widthM));
    updateSliderValueBadge('popup-rotation', 'popup-rotation-val', v => formatRotation(v));
  };

  document.getElementById('popup-surface-enabled')?.addEventListener('change', onPopupInput);
  ['popup-spacing', 'popup-width', 'popup-rotation'].forEach(id => {
    document.getElementById(id)?.addEventListener('input', onPopupInput);
  });
  ['popup-spacing-fixed', 'popup-rotation-fixed', 'popup-width-fixed'].forEach(id => {
    document.getElementById(id)?.addEventListener('change', onPopupInput);
  });
}

function wireFootprintEditor() {
  const applySite = () => {
    buildPergolaGeometry();
    markComfortStale();
    updateSolarPosition();
  };

  const onWidth = function () {
    state.pergola.width = metersFromLengthSlider(parseFloat(this.value));
    document.getElementById('pergola-width-val').innerText = formatLength(state.pergola.width, 1);
    applySite();
  };
  const onDepth = function () {
    state.pergola.depth = metersFromLengthSlider(parseFloat(this.value));
    document.getElementById('pergola-depth-val').innerText = formatLength(state.pergola.depth, 1);
    applySite();
  };
  const onHeight = function () {
    state.pergola.height = metersFromLengthSlider(parseFloat(this.value));
    document.getElementById('pergola-height-val').innerText = formatLength(state.pergola.height, 1);
    applySite();
  };
  const onPlaneHeight = function () {
    state.analysisPlaneHeight = metersFromLengthSlider(parseFloat(this.value));
    document.getElementById('analysis-plane-height-val').innerText = formatLength(state.analysisPlaneHeight, 1);
    applySite();
  };
  const onGridDensity = function () {
    state.analysisGridDensity = parseInt(this.value, 10);
    document.getElementById('analysis-grid-density-val').innerText =
      `${state.analysisGridDensity}\u00D7${state.analysisGridDensity}`;
    applySite();
  };

  document.getElementById('pergola-width')?.addEventListener('input', onWidth);
  document.getElementById('pergola-depth')?.addEventListener('input', onDepth);
  document.getElementById('pergola-height')?.addEventListener('input', onHeight);
  document.getElementById('analysis-plane-height')?.addEventListener('input', onPlaneHeight);
  document.getElementById('analysis-grid-density')?.addEventListener('input', onGridDensity);

  document.getElementById('toggle-analysis-plane')?.addEventListener('click', () => {
    state.showAnalysisPlane = !state.showAnalysisPlane;
    applyAnalysisVisualVisibility();
  });
  document.getElementById('toggle-sensor-labels')?.addEventListener('click', () => {
    if (!state.showAnalysisPlane) return;
    state.showSensorLabels = !state.showSensorLabels;
    applyAnalysisVisualVisibility();
  });
  document.getElementById('toggle-shade-impact')?.addEventListener('click', () => {
    if (!state.shadeImpactGrid.length) return;
    state.showShadeImpact = !state.showShadeImpact;
    applyShadeImpactVisibility();
  });
}

function syncSurfaceToggleUI() {
  updateSurfaceChips();
}

function setSurfaceEnabled(wall, enabled) {
  state.louverEnabled[wall] = enabled;
  updateSurfaceChips();
  buildPergolaGeometry();
  markComfortStale();
}

function setupUIListeners() {
  wireSurfaceEditor();
  wireFootprintEditor();
  updateSurfaceChips();
  applyShadeImpactVisibility();

  window.comfortOptimizer = {
    getOccupiedTime: () => ({ ...state.occupiedTime }),
    applyOccupiedTime,
    getUnitSystem: () => state.unitSystem,
    setUnitSystem,
    getStructure: () => ({ opacity: state.structureOpacity, hidden: state.structureHidden }),
    applyStructure({ opacity, hidden }) {
      state.structureOpacity = opacity;
      state.structureHidden = hidden;
      applyStructureVisibility();
    },
  };

  document.getElementById('back-to-analysis-btn')?.addEventListener('click', () => {
    window.location.href = '/analysis.html';
  });

  // Back to map (Climate Canvas location picker)
  document.getElementById('back-to-map-btn').addEventListener('click', function() {
    window.location.href = '/';
  });

  document.getElementById('optimize-btn').addEventListener('click', runComfortOptimization);
  document.getElementById('calc-utci-btn')?.addEventListener('click', () => {
    calculateComfortKPIs({ showProgress: true });
  });
  document.getElementById('calc-shade-impact-btn')?.addEventListener('click', () => {
    calculateShadeImpactGrid();
  });

  notifyOccupiedTimeUpdate();

  // --- Timeline scrub controls ---
  const playBtn = document.getElementById('play-btn');
  const playIcon = document.getElementById('play-icon');
  const pauseIcon = document.getElementById('pause-icon');
  
  playBtn.addEventListener('click', function() {
    if (state.isTimelinePlaying) {
      // Pause
      state.isTimelinePlaying = false;
      playIcon.style.display = 'block';
      pauseIcon.style.display = 'none';
      clearInterval(state.timelineInterval);
    } else {
      // Play animation loop
      state.isTimelinePlaying = true;
      playIcon.style.display = 'none';
      pauseIcon.style.display = 'block';
      
      state.timelineInterval = setInterval(() => {
        const slider = document.getElementById('timeline-hour');
        let val = parseFloat(slider.value) + 0.15; // Animation speed step
        if (val >= 24) val = 0;
        slider.value = val;
        
        // Fire timeline update
        updateTimeFromSlider(val);
      }, 50);
    }
  });
  
  document.getElementById('timeline-hour').addEventListener('input', function() {
    const val = parseFloat(this.value);
    updateTimeFromSlider(val);
  });
  
  // Month & Day dropdowns
  const mSel = document.getElementById('month-selector');
  const dSel = document.getElementById('day-selector');
  
  mSel.addEventListener('change', function() {
    populateDaysSelector();
    updateDateFromSelectors();
  });
  
  dSel.addEventListener('change', function() {
    updateDateFromSelectors();
  });
}

function populateDaysSelector() {
  const mSel = document.getElementById('month-selector');
  const dSel = document.getElementById('day-selector');
  const month = parseInt(mSel.value, 10);
  
  const daysInMonth = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  const maxDay = daysInMonth[month - 1];
  
  const prevSelectedDay = parseInt(dSel.value, 10) || 15;
  dSel.innerHTML = "";
  
  for (let i = 1; i <= maxDay; i++) {
    const opt = document.createElement('option');
    opt.value = i;
    opt.innerText = i;
    if (i === Math.min(prevSelectedDay, maxDay)) opt.selected = true;
    dSel.appendChild(opt);
  }
}

function updateDateFromSelectors() {
  const mSel = document.getElementById('month-selector');
  const dSel = document.getElementById('day-selector');
  const month = parseInt(mSel.value, 10) - 1;
  const day = parseInt(dSel.value, 10) || 15;
  
  const currentHour = state.selectedDate.getHours();
  const currentMin = state.selectedDate.getMinutes();
  
  state.selectedDate = new Date(2026, month, day, currentHour, currentMin);
  updateSolarPosition();
}

function updateTimeFromSlider(val) {
  const hour = Math.floor(val);
  const min = Math.floor((val - hour) * 60);
  
  // Format string for timeline badge
  const hrStr = hour.toString().padStart(2, '0');
  const minStr = min.toString().padStart(2, '0');
  document.getElementById('timeline-time-val').innerText = `${hrStr}:${minStr}`;
  
  state.selectedDate.setHours(hour, min);
  updateSolarPosition();
}

async function loadStoredWeatherObj() {
  try {
    const bundle = await get(WEATHER_BUNDLE_KEY);
    if (bundle?.solar) return bundle.solar;
    const solar = await get(WEATHER_STORAGE_KEY);
    if (solar) return solar;
    const raw = sessionStorage.getItem(WEATHER_STORAGE_KEY);
    if (raw) return JSON.parse(raw);
    return null;
  } catch (err) {
    console.error('Failed to load weather from storage:', err);
    return null;
  }
}

function startApp() {
  setupUIListeners();
  setUnitSystem(state.unitSystem);
  populateDaysSelector();
  updateDateFromSelectors();

  void loadStoredWeatherObj().then(weatherObj => {
    if (!weatherObj) {
      window.location.href = '/';
      return;
    }
    try {
      loadWeatherData(weatherObj);
    } catch (err) {
      console.error('Failed to load weather:', err);
      window.location.href = '/';
    }
  });
}

function bootOptimizer() {
  startApp();
  window.addEventListener('load', () => {
    if (!renderer) scheduleInitThreeJS();
    else triggerCanvasResize();
  });
}

if (document.readyState === 'complete' || document.readyState === 'interactive') {
  bootOptimizer();
} else {
  window.addEventListener('DOMContentLoaded', bootOptimizer);
}
