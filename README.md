# Solar Comfort Optimizer

A web-based 3D architectural comfort design tool that optimizes pergola louvers (fins and slats) to maximize outdoor thermal comfort.

## Project structure

| Path | Role |
|------|------|
| `index.html` + `src/` | **Location picker** — carbon copy of [Climate Canvas](https://github.com/I-needcoffee/Our_Curious_Climate) map flow (`MapSelector.tsx`) |
| `public/optimizer.html` | **3D comfort optimizer** after weather is selected |
| `public/app.js` | Three.js viewport, UTCI comfort math, optimization |
| `public/optimizer.css` | Optimizer UI styling |
| `public/utci.js` | UTCI polynomial helpers |

Weather selection uses the same React + Leaflet stack as Climate Canvas (search → nearest stations, orange pins, OneBuilding KML toggle, EPW/ZIP loading). After you pick a file, weather is stored in `sessionStorage` and the app navigates to the 3D optimizer.

## Running locally

```bash
npm install
npm run dev
```

Open **http://localhost:5173/** for the map. Select a location and weather file to continue to the optimizer.

The Vite dev server includes API proxies for Nominatim geocoding and OneBuilding EPW downloads (`/api/nominatim`, `/api/proxy-epw`, `/api/proxy-binary`) — same as Climate Canvas.

## Build

```bash
npm run build
npm run preview
```
