<p align="center">
  <img src="assets/icon.svg" width="92" height="92" alt="TrainRadar icon" />
</p>

<h1 align="center">TrainRadar India</h1>

<p align="center">
  <b>A flight-radar-style live map of every train running across Indian Railways.</b><br/>
  Powered by official <b>NTES / CRIS</b> live running status · 5,000+ timetables · 8,697 stations · no API keys
</p>

<p align="center">
  <img alt="Live NTES" src="https://img.shields.io/badge/LIVE-NTES%20%2F%20CRIS-10b981?style=for-the-badge" />
  <img alt="React 19" src="https://img.shields.io/badge/React-19-61dafb?style=for-the-badge&logo=react&logoColor=0b101d" />
  <img alt="Vite 8" src="https://img.shields.io/badge/Vite-8-646cff?style=for-the-badge&logo=vite&logoColor=white" />
  <img alt="TypeScript 7" src="https://img.shields.io/badge/TypeScript-7-3178c6?style=for-the-badge&logo=typescript&logoColor=white" />
  <img alt="MapLibre GL JS 6" src="https://img.shields.io/badge/MapLibre-GL%20JS%206-38bdf8?style=for-the-badge" />
  <img alt="101 tests passing" src="https://img.shields.io/badge/tests-101%20passing-22c55e?style=for-the-badge&logo=vitest&logoColor=white" />
</p>

> [!WARNING]
> **Disclaimer:** TrainRadar is an independent project and is **not affiliated with or endorsed by Indian Railways, IRCTC, CRIS or NTES**. Live feeds, timetables, positions, delays, ETAs and station boards may be delayed, incomplete, inaccurate or unavailable, and positions between station reports are estimates — not GPS.
> **You use TrainRadar at your own risk. We are not responsible or liable for any inconsistencies, data issues, inaccuracies, losses or damages arising from the use of this app or its data.** Always verify travel information with official Indian Railways sources before making decisions.

<p align="center">
  <img src="assets/screenshots/hero.png" alt="TrainRadar India live map showing the national fleet, the selected Sachkhand Express route, NTES live status and delay, and its timetable timeline" />
</p>

<p align="center">
  <sub>Live fleet across India · route for <code>12716 SACHKHAND EXP</code> · official NTES delay, next platform, coach order and stop timeline</sub>
</p>

## ✨ Why TrainRadar?

Most train sites show a text status or a stale timetable. TrainRadar puts **every train that Indian Railways confirms is running right now** on one live map, and lets you drill into any of them like a flight tracker.

- 🛰️ **Truly live fleet** — continuously sweeps NTES for all 5,083 trains in the dataset (with a short pause between sweeps) and shows only verified running trains (typically ~700 at a time), filtering out days-old ghost instances. Repeated consecutive request failures abort a sweep early instead of hammering the upstream; old carried-forward records are bounded and the feed is flagged stale.
- 🗺️ **Live positions anchored to real NTES reports** — each marker is anchored to NTES's last reported station event (arrived / departed + time + delay) and interpolated along the train's **current NTES timetable leg** to the next actual halt.
- 🚆 **Official current NTES routes, schedules & names** — live trains use NTES's own timetable (major halts + WTT points) and identity, not the older open dataset, so renamed stations and current schedules are handled accurately.
- 📋 **Rich train detail** — NTES delay, last reported station & age, expected next stop, journey progress, next platform, full coach order, NTES update notes, and a stop timeline with NTES actual/expected times and delay badges.
- 🏙️ **Live NTES station boards** — next 4 hours of arrivals & departures with expected times, platforms, delays, cancellations, diverted flags, at-platform state, and “NTES only” local trains/specials not in the timetable dataset.
- 🔍 **Search that finds live trains** — by number, name (including official NTES live names), station or code; running trains and live matches rank first.
- 📍 **My location & onboard GPS (opt-in)** — see your blue dot with accuracy circle, nearest running trains & stations, and use your device’s GPS as the actual live position of the train you are travelling on. Coordinates are not sent to the TrainRadar backend; basemap tiles are still requested from Esri (see below).
- ⏳ **Time travel (`SIM`)** — jump to any IST date & time or nudge ±1h / ±6h to replay the published open timetable, clearly labelled as simulation.
- 🎥 **Follow mode, fleet layers, deep links, dark/light basemaps, responsive mobile sheet** — `?train=12951` and `?station=NDLS` links are shareable.

## 📸 Screenshots

<table>
  <tr>
    <td width="68%" valign="top">
      <img src="assets/screenshots/station-board.png" alt="NTES live station board for New Delhi showing expected times, platforms, delays and statuses" width="100%" />
      <br/><sub><b>Live station boards</b> — expected times, platforms, delays and NTES-only locals</sub>
    </td>
    <td width="32%" valign="top" align="center">
      <img src="assets/screenshots/mobile.png" alt="TrainRadar on mobile showing a live Rajdhani Express with NTES status" width="240" />
      <br/><sub><b>Mobile bottom sheet</b> — live status, delay, next stop and coach order</sub>
    </td>
  </tr>
</table>

## 🚀 Quick start

Requires **Node `^20.19.0 || >=22.12.0`** (developed on Node 26; enforced via `engines` in `package.json`) and internet access for NTES + map tiles.

```bash
npm install
npm run dev        # Vite dev server + live API → http://127.0.0.1:5173
```

Production build with the bundled live backend:

```bash
npm run build && npm start   # → http://127.0.0.1:4173
```

| Script | What it does |
| --- | --- |
| `npm run dev` | Vite dev server on `:5173`; `/api/*` served by the live-service middleware |
| `npm run build` | Type-check (`tsc --noEmit`) + production build to `dist/` |
| `npm start` | Standalone Node server (`server.mjs`): serves `dist/` **and** the live API on `:4173` |
| `npm run preview` | Vite preview on `:4173` with the live API middleware |
| `npm test` | Vitest suite — IST maths, datetime validation, timetable engine, NTES parsers, cache/staleness/sweep handling, API CORS/validation/rate limits, live interpolation, boards, search (101 tests) |
| `npm run data` | Rebuild `public/data/radar.json` from the open timetable dataset (needs network) |

> **First run:** the live service starts with a full NTES fleet sweep (~40 s) and prefetches current schedules for active trains. Until the live fleet is ready the UI shows a clearly labelled timetable estimate; if schedule prefetch yields nothing, live mode falls back to route-verified timetable routes after a short bounded wait instead of waiting indefinitely. Subsequent runs load `.cache/` instantly (flagged stale once older than 4 minutes until a fresh sweep completes).

## 📍 Device location & onboard GPS (opt-in)

<p align="center">
  <img src="assets/screenshots/nearby-gps.png" alt="TrainRadar with device location active: blue dot near New Delhi, Nearby panel with nearest trains and stations, and onboard GPS active for Kerala SF Express" width="100%" />
</p>

- **My location & nearby** — click the crosshair in the map controls. Your browser asks for location permission; once allowed, a blue dot with an accuracy circle appears on the map and a **Near you** panel lists the nearest running trains and stations with straight-line distances. Click any train or station to open it.
- **Onboard GPS** — in any live train’s panel, click **Use GPS**. When you are actually travelling on that train, the marker moves to your device’s real coordinates (shown as `GPS · your device`), speed uses device GPS when available, and covered distance / progress / next stop are snapped to the nearest point on the train’s NTES route. The panel shows fix accuracy and distance from the route; click **Stop** to return to the NTES-interpolated estimate.
- **Private by design (with third-party tile caveat)** — geolocation is read directly in your browser and kept in memory for the session only; coordinates are never sent to the TrainRadar backend or other users. However, the map basemap is loaded from Esri (`server.arcgisonline.com`), and when the map centers on your location the requested tile coordinates can reveal your approximate area to Esri — the same is true of browser/OS network-assisted geolocation. Closing the Nearby panel or clicking **Stop** ends location sharing and clears the fix; onboard GPS override is also cleared.
- **Requirements & limits** — browser geolocation requires HTTPS (or `localhost`). GPS accuracy varies (especially indoors or on moving trains), and browser/device location can be unavailable or denied. Only enable onboard GPS while you are genuinely on that train.

## 🧠 How it works

```mermaid
flowchart LR
    subgraph IR["Indian Railways · NTES / CRIS"]
        GI["GetTrainInstance: live position events"]
        FR["ShowFullRunJson: current schedules & run details"]
        SB["TrainsAtStationJson: station boards"]
    end

    subgraph BE["Node live backend"]
        SW["Fleet sweep (pause ~4 s): 5,083 trains"]
        SC["Schedule prefetch + disk caches"]
        API["/api/live · /api/schedules · /api/train/:no · /api/station/:code"]
    end

    subgraph FE["React + MapLibre frontend"]
        ENG["Radar engine: event-anchored interpolation"]
        UI["Live map · train panel · station boards"]
    end

    GI --> SW --> API
    FR --> SC --> API
    SB --> API
    API --> ENG --> UI
```

1. **Fleet sweep** — the backend calls `GetTrainInstance` for every train in the dataset. An instance counts as live only when `trainStatus = 1` (departed, not yet arrived), its position event parses and is fresh (≤ 12 h old), and it is not reported at the destination. Consecutive request failures (24 with no success) abort a sweep early with exponential backoff (15 s up to 2 min), keeping the previous live set instead of looping for hours; records carried forward through individual errors are dropped after 10 minutes, and data is marked stale immediately after an aborted sweep or when the sweep/any included record is older than 4 minutes. An aborted first sweep (no prior live set) returns an error so the UI shows the labelled timetable estimate instead of waiting in “syncing” forever.
2. **Current schedules** — active trains get a `ShowFullRunJson` schedule fetch, flattened into major halts + nested `WTTSTNS` passing points, cached in `.cache/ntes-schedules.json` (24 h). The live set is served by `/api/live`; schedules are versioned and served by `/api/schedules`.
3. **Event-anchored interpolation** — the client resolves the reported station on the train's NTES route, sits at the halt for its scheduled halt time after an `AR` event, then interpolates along the route polyline to the **next actual halt** using the current NTES leg duration and the reported event time. Overdue reports clamp at the next halt; off-route/diverted reports are omitted rather than guessed.
4. **On-demand detail** — selecting a live train fetches fresh run detail (ETAs, platforms, coach order, NTES delay/update text) and overlays it on the schedule timeline. Station panels fetch live NTES boards with short TTL caches.
5. **Offline / SIM fallback** — the open timetable dataset (`public/data/radar.json`) powers time-travel replay and the clearly labelled estimate shown when the live API is unavailable.

### API routes

| Route | Purpose |
| --- | --- |
| `GET /api/live` | Verified running fleet + sync metadata (`scheduleVersion`, sweep stats, stale flag) |
| `GET /api/schedules` | Current NTES schedules for active trains |
| `GET /api/train/:no?startDate=DD-Mon-YYYY` | Normalized NTES full-run detail for a train |
| `GET /api/station/:code?hours=4&name=...` | Normalized NTES live station board |
| `GET /api/health` | Readiness/degraded status, sweep & schedule-cache stats (no filesystem paths or raw errors) |

## ⚡ Accuracy: what is live and what is estimated

> **Live ≠ GPS.** Indian Railways does not publish live GPS positions. TrainRadar only plots trains NTES confirms are running, but between NTES station reports the marker is interpolated along the timetable leg. The UI always shows the NTES last report, its age and the data source (`LIVE · NTES`, `SYNCING NTES`, `ESTIMATE`, `SIM · TIMETABLE`).

- **Running set & routes:** official NTES (`GetTrainInstance` + current `ShowFullRunJson` schedules) — live mode shows `LIVE · NTES`.
- **Device GPS:** opt-in positions come from your own browser/device and are clearly marked `GPS · your device`; they override only that train’s marker/progress and are not sent to the TrainRadar backend. Basemap tiles are fetched from Esri and may reveal the approximate map area to that provider.
- **Delays:** NTES-reported delay; when the fleet position text omits a delay suffix — or the cached value is unknown — it is treated as unknown rather than “on time”, and the selected-train panel fills in the official NTES `LDEL` delay. For interpolation and minor-stop timeline shifts an unknown fleet delay is treated as no-delay until NTES run detail (`LDEL`) is available.
- **Stop timelines:** NTES actual/expected times and delay badges on NTES halts; minor WTT points show the current NTES schedule shifted by the interpolated delay.
- **Station boards:** NTES expected times (schedule + NTES delay), platforms, coach order, cancellation/divert flags; falls back to a labelled timetable estimate if NTES has no board for a code.
- **Diverted trains** reporting outside their scheduled WTT route are omitted (~2% of the live set) because their diverted path geometry is unavailable.
- **Open dataset caveat:** the open timetable dataset is stale in places and has some mismatched number→route pairings — which is exactly why live mode uses NTES identity/schedules and only uses the open dataset for station coordinates, search, offline/SIM mode and fallback.
- **NTES endpoint:** public but undocumented mobile API (reverse-engineered mobile-client envelope constants, not credentials; endpoint/User-Agent overridable via `NTES_ENDPOINT`/`NTES_USER_AGENT`). Failed requests are retried, full sweeps have a deadline, a consecutive-failure/error-rate circuit breaker with exponential backoff, and the last good state is kept and flagged stale if upstream fails.

## 🏗️ Project structure

```text
server/
  ntes.mjs           NTES/CRIS client, AES envelope, parsers & normalizers
  live-service.mjs   fleet sweep, schedule prefetch, caches, API data layer
  api.mjs            /api/* routes (validation, rate limits, gzip, CORS/OPTIONS)
  api.test.mjs       API CORS/validation/error tests
  vite-plugin.mjs    mounts API in Vite dev/preview
  ntes.test.mjs      parser/normalizer tests
  live-service.test.mjs  cache, staleness, sweep & fallback tests
server.mjs           standalone production server (static dist + API)
src/
  lib/engine.ts      timetable + live route engine (event-anchored interpolation)
  lib/hooks.ts       live feed, schedules, train run & station board hooks
  lib/live.ts        live/estimate/sim mode derivation + station aliases
  components/        MapView (MapLibre), TopBar, TrainPanel, StationPanel, SearchBox, …
  lib/engine.test.ts / live.test.ts / format.test.ts
public/data/radar.json   open timetable dataset (5,083 trains, 8,697 stations)
scripts/build-data.mjs   rebuilds radar.json from open data
```

## 🛠️ Tech stack

React 19 · TypeScript 7 · Vite 8 · Tailwind CSS v4 · MapLibre GL JS 6 (Esri Canvas basemaps) · lucide-react · Fontsource variable fonts (Inter, Space Grotesk, JetBrains Mono) · Vitest 5 · Node.js ESM backend (no framework, no database, no API keys).

## 🌐 Deployment & configuration

The simplest all-in-one deployment is `npm run build && npm start`: `server.mjs` serves `dist/` and the live API from one origin (`:4173`). For hosting behind a proxy/container, set `PORT` and `HOST=0.0.0.0` (defaults to `127.0.0.1`). Browser geolocation requires HTTPS or `localhost`.

The SPA can also be hosted separately from the backend:

- **`VITE_API_BASE`** — backend origin for `/api/*` calls, e.g. `https://api.example.com` (default empty = same-origin relative `/api/*`). Cross-origin browser access is **off by default**; enable it on the backend with `CORS_ORIGINS` (comma-separated origins, or `*` for any). `OPTIONS` preflight is handled.
- **`VITE_BASE_PATH`** — public base path for subpath hosts such as GitHub Pages project sites, e.g. `/trainradar/` (default `/`). Vite rewrites asset/favicon URLs accordingly, and `server.mjs` honors the same `VITE_BASE_PATH`/`BASE_PATH` env (or `.env`) when serving `dist/`.
- **`CORS_ORIGINS`, rate limits & upstream caps** — per-IP (`API_RATE_LIMIT_PER_MIN`, `API_UPSTREAM_RATE_LIMIT_PER_MIN`), global (`API_GLOBAL_RATE_LIMIT_PER_MIN`) and concurrent upstream caps (`API_UPSTREAM_CONCURRENCY`) protect the backend/NTES from abuse; set `TRUST_PROXY=1` behind a reverse proxy so `X-Forwarded-For` is used. Responses are gzip-compressed in production, and `/api/health` no longer exposes filesystem paths or raw errors.
- The timetable dataset (`public/data/radar.json`) is copied into the static build, so the frontend still works without the backend and falls back to a labelled timetable estimate.

`.env.example` documents both client and server variables (`.env` is loaded by `npm run dev`/`preview` and `server.mjs`; shell env wins). The API is unauthenticated and read-only; for public internet exposure, put it behind a reverse proxy/CDN with caching and additional rate limiting to protect the upstream NTES endpoint.

## ⚠️ Disclaimer & limitation of liability

TrainRadar is an independent, unofficial project. It is **not affiliated with, endorsed by, or connected to Indian Railways, IRCTC, CRIS, NTES or any government body**.

The app aggregates data from third-party and official public sources and estimates positions between station reports. Device-based location and onboard GPS are supplied by your own browser/device and may also be inaccurate. Data can be incomplete, delayed, outdated, misclassified, unavailable, or contain errors or inconsistencies (including train identities, routes, timings, delays, platforms, coach positions and station boards).

**This software and all data are provided “as is”, without warranty of any kind. You use TrainRadar entirely at your own risk. We are not responsible or liable for any inconsistencies, data issues, inaccuracies, service interruptions, losses or damages arising from the use of, or reliance on, this app or its data.** Do not rely on TrainRadar as your sole source for travel decisions — always confirm with official Indian Railways sources.

## 🗺️ Data & attribution

- **Live running status, schedules, station boards:** Indian Railways **NTES / CRIS** (`enquiry.indianrail.gov.in`) via its public mobile endpoint — the official source behind IRCTC's live running status. (The NTES/CRIS endpoint is used directly.)
- **Offline timetable & station coordinates:** Indian Railway Data (`prasenjit-27/Indian-Railway-Data`, MIT), derived from DataMeet open Indian Railways datasets.
- **Basemap:** Esri Canvas `World_Dark_Gray_Base` / `World_Light_Gray_Base` with label overlays — © Esri, HERE, Garmin, © OpenStreetMap contributors.

No API keys, accounts or paid feeds are required.

---

<p align="center">
  <sub>Built for train watchers, map nerds and anyone who has ever waited on a platform wondering “where is my train?”</sub><br/>
  <b>If TrainRadar is useful to you, consider giving it a ⭐!</b>
</p>
