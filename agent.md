# Solar Comfort Optimizer - Development Handoff Summary

This file summarizes the current state of the Solar Comfort Optimizer project, including architectural intent, changes made so far, identified issues, and items in progress.

---

## 1. Intent & Project Goals
- **Goal:** Enable the 3D optimizer space (Pergola Comfort Optimizer) to load and render out-of-the-box on all modern browsers, including environments with disabled hardware acceleration (e.g., software rendering).
- **Strategy:** Upgrade the 3D graphics stack from Three.js v128 (WebGL1) to Three.js v160 (WebGL2). WebGL2 is highly standardized and has excellent native software emulation (SwiftShader/ANGLE) in modern browsers, allowing it to render without throwing WebGL errors.
- **Modularity:** Migrate the script loading to modern ES modules using **import maps** so that Three.js and OrbitControls are loaded cleanly without bundlers or complex build setups.

---

## 2. What Has Been Done So Far

### HTML Refactoring (`index.html`)
- **Import Maps added:** Added a `<script type="importmap">` tag referencing Three.js v160 (`three` and `three/addons/controls/OrbitControls.js` from unpkg).
- **Removed Old Scripts:** Removed the old script tags that synchronously loaded Three.js v128 and OrbitControls v128.
- **ES Module Script Loading:** Modified the main application script tag to load as an ES module:
  ```html
  <script type="module" src="app.js?v=160"></script>
  ```

### JavaScript Refactoring (`app.js`)
- **Imports added:** Prepended the following ES module imports to the top of `app.js`:
  ```javascript
  import * as THREE from 'three';
  import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
  ```
- **OrbitControls Instantiation:** Refactored the OrbitControls constructor call from `new THREE.OrbitControls(...)` to `new OrbitControls(...)`.
- **Global Scope Exposure:** Attached interactive callback functions to the global `window` object:
  ```javascript
  window.loadOnlineEPW = loadOnlineEPW;
  window.loadManualLocation = loadManualLocation;
  ```
  *Why:* Since ES modules have their own isolated scope, this makes these functions visible to Leaflet popup template HTML string `onclick` attributes (e.g., `onclick="loadManualLocation(...)"`).

---

## 3. Current Issues & Identified Bugs

### Issue A: Map Failing to Load due to 404 on `app.js?v=160` (Critical)
- **Problem:** The simple static server included in the sandbox runs a basic path matcher:
  ```javascript
  let filePath = path.join(__dirname, req.url === '/' ? 'index.html' : req.url);
  ```
  When the browser requests `app.js?v=160`, the server searches for a file literally named `app.js?v=160` on the filesystem. Since it doesn't exist, it returns `404 Not Found`, causing `app.js` to never load.
- **Fix:** In `index.html`, strip the version query parameter from the script tag so it is simply:
  ```html
  <script type="module" src="app.js"></script>
  ```

### Issue B: Potential DOM Loading Race Condition
- **Problem:** Because ES modules (`type="module"`) are deferred and loaded asynchronously, `app.js` may finish loading *after* the browser's global `window` `load` event has already fired. Consequently, `window.addEventListener('load', ...)` registered inside `app.js` is never called, and the Leaflet map and UI listener initialization never run.
- **Fix:** Replace the onload event listener at the end of `app.js` with a check that fires immediately if the document is already interactive or complete:
  ```javascript
  function startApp() {
    initMap();
    setupUIListeners();
    populateDaysSelector();
    updateDateFromSelectors();
    
    // Geolocation trigger
    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (position) => {
          const lat = position.coords.latitude;
          const lng = position.coords.longitude;
          map.setView([lat, lng], 10);
        },
        (error) => {
          console.warn("Geolocation failed/denied, defaulting to Seattle:", error);
          map.setView([47.6062, -122.3321], 10); // Center on Seattle
        },
        { timeout: 5000 }
      );
    } else {
      map.setView([47.6062, -122.3321], 10); // Center on Seattle
    }

    loadNrelStationsDatabase(true);
  }

  if (document.readyState === 'complete' || document.readyState === 'interactive') {
    startApp();
  } else {
    window.addEventListener('DOMContentLoaded', startApp);
  }
  ```

---

## 4. Items in Progress & Next Steps
1. **Remove Query Parameter from Script Tag:** Change `app.js?v=160` to `app.js` in `index.html` (Line 308).
2. **Apply DomReady Fix in `app.js`:** Update the initialization listener at the bottom of `app.js` (Lines 2282–2310) using the code block in the section above.
3. **Verify:**
   - Launch your static server (e.g. `npx http-server .` or Python `python -m http.server 8000`).
   - Open `http://localhost:8000`.
   - Confirm the Leaflet map renders correctly, location marker selection works, and the 3D pergola viewport renders comfortably on load.
