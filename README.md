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
  <img alt="151 tests passing" src="https://img.shields.io/badge/tests-151%20passing-22c55e?style=for-the-badge&logo=vitest&logoColor=white" />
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
- 🎫 **Reservation chart & vacant berths** — open the **Chart** panel (clipboard icon in the header) for any train/date/boarding station: IRCTC Online Charts coach composition, whole-journey vacancy counts, segment-wise vacant berths (free `from → to`), and a colour-coded berth layout showing each berth's occupied/vacant segments, quota and where passengers board and de-board (no passenger names). Prepared charts only — roughly 4–5 h before departure and final ~30 min before, not live availability.
- 🔍 **Search that finds live trains** — by number, name (including official NTES live names), station or code; running trains and live matches rank first.
- 📍 **My location & onboard GPS (opt-in)** — see your blue dot with accuracy circle, nearest running trains & stations, and use your device’s GPS as the actual live position of the train you are travelling on. Coordinates are not sent to the TrainRadar backend; basemap tiles are still requested from Esri (see below).
- ⏳ **Time travel (`SIM`)** — jump to any IST date & time or nudge ±1h / ±6h to replay the published open timetable, clearly labelled as simulation.
- 🎥 **Follow mode, fleet layers, deep links, night/day/satellite basemaps, responsive mobile sheet** — switching to **Satellite** zooms close to the selected live train with a tilted perspective so you can watch the countryside/station surroundings go by; `?train=12951` and `?station=NDLS` links are shareable.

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
| `npm test` | Vitest suite — IST maths, datetime validation, timetable engine, NTES parsers, cache/staleness/sweep handling, API CORS/validation/rate limits, IRCTC chart parsing/lazy layouts/diagrams, live interpolation, boards, search, timetable refresh (151 tests) |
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
| `GET /api/chart/:trainNo?date=YYYY-MM-DD&boarding=CODE` | IRCTC reservation chart: coach composition and segment vacancies; add `&layouts=1` to also fetch every coach's berth layout (off by default — it fans out one upstream call per coach) |
| `GET /api/health` | Readiness/degraded status, sweep & schedule-cache stats (no filesystem paths or raw errors) |

## ⚡ Accuracy: what is live and what is estimated

> **Live ≠ GPS.** Indian Railways does not publish live GPS positions. TrainRadar only plots trains NTES confirms are running, but between NTES station reports the marker is interpolated along the timetable leg. The UI always shows the NTES last report, its age and the data source (`LIVE · NTES`, `SYNCING NTES`, `ESTIMATE`, `SIM · TIMETABLE`).

- **Running set & routes:** official NTES (`GetTrainInstance` + current `ShowFullRunJson` schedules) — live mode shows `LIVE · NTES`.
- **Device GPS:** opt-in positions come from your own browser/device and are clearly marked `GPS · your device`; they override only that train’s marker/progress and are not sent to the TrainRadar backend. Basemap tiles are fetched from Esri and may reveal the approximate map area to that provider.
- **Delays:** NTES-reported delay; when the fleet position text omits a delay suffix — or the cached value is unknown — it is treated as unknown rather than “on time”, and the selected-train panel fills in the official NTES `LDEL` delay. For interpolation and minor-stop timeline shifts an unknown fleet delay is treated as no-delay until NTES run detail (`LDEL`) is available.
- **Stop timelines:** NTES actual/expected times and delay badges on NTES halts; minor WTT points show the current NTES schedule shifted by the interpolated delay.
- **Station boards:** NTES expected times (schedule + NTES delay), platforms, coach order, cancellation/divert flags; falls back to a labelled timetable estimate if NTES has no board for a code.
- **Reservation charts / vacant berths:** IRCTC’s public Online Charts service (the same data as the IRCTC “Reservation Chart” page). Charts are prepared only a few hours before departure (first chart ~4–5 h before, final ~30 min before); “whole-journey vacant” counts come from the coach composition, while segment-wise vacancies and berth layouts come from the prepared chart and are **not live bookable availability**. Berth segments list station codes, quota codes and occupied/vacant windows — passenger names are never fetched. IRCTC’s Akamai edge holds plain HTTP clients (no answer until timeout) and blocks many cloud/datacenter IPs. The backend therefore uses the Node browser-fingerprint transport (`node-awesome-tls` / bogdanfinn `tls-client`, in-process, no extra runtime): it sends a real Chrome/Safari/Firefox TLS/HTTP2 profile, automatically loads the public `/online-charts/` page once to bootstrap fresh Akamai cookies (no manual `IRCTC_COOKIE` needed), refreshes them automatically on 401/403, and cycles profiles with pacing and retries on held requests; renewed cookies are kept in memory. `IRCTC_COOKIE` remains an optional override. Its native library is downloaded once on first use; if it is unavailable the client falls back to plain fetch (works only where Akamai does not hold the connection). Coach berth layouts are fetched lazily for the selected coach to keep chart loading fast and gentle on IRCTC; callers that really want every coach's layout must opt in with `layouts=1`. The native-fetch fallback also bootstraps/refreshes cookies from the public page. If IRCTC fails or blocks an individual class/coach request, the response keeps the rest of the chart and carries `partial` + `warnings` so the UI can flag incomplete counts instead of showing a misleading zero.
- **Diverted trains** reporting outside their scheduled WTT route are omitted (~2% of the live set) because their diverted path geometry is unavailable.
- **Open dataset caveat:** the open timetable dataset is stale in places and has some mismatched number→route pairings — which is exactly why live mode uses NTES identity/schedules and only uses the open dataset for station coordinates, search, offline/SIM mode and fallback. To keep search/map coverage current, the server automatically refreshes a supplemental NTES timetable: on startup and every 6 hours (`TIMETABLE_REFRESH_INTERVAL_MS`) it scans NTES’s train directory (`FindTrainJson`), discovers trains missing from the bundled snapshot, fetches their current NTES schedules (`GetTrainSchedule`), caches them in `.cache/extra-trains.json` (served at `/api/extra-trains`, also seeded from `public/data/extra-trains.json` for static hosting), and includes those train numbers in the live sweep. Local/suburban types are skipped by default; set `TIMETABLE_REFRESH_INCLUDE_LOCAL=1` to include them (`TIMETABLE_REFRESH_CONCURRENCY`, `TIMETABLE_REFRESH=0` also configurable).
- **NTES endpoint:** public but undocumented mobile API (reverse-engineered mobile-client envelope constants, not credentials; endpoint/User-Agent overridable via `NTES_ENDPOINT`/`NTES_USER_AGENT`). Failed requests are retried, full sweeps have a deadline, a consecutive-failure/error-rate circuit breaker with exponential backoff, and the last good state is kept and flagged stale if upstream fails.

## 🏗️ Project structure

```text
server/
  ntes.mjs           NTES/CRIS client, AES envelope, parsers & normalizers
  live-service.mjs   fleet sweep, schedule prefetch, caches, API data layer
  api.mjs            /api/* routes (validation, rate limits, gzip, CORS/OPTIONS)
  irctc-charts.mjs   IRCTC Online Charts client (composition, vacant berths, lazy layouts)
  irctc-transport.mjs  Node browser-fingerprint transport (node-awesome-tls, paced retries, cookies)
  irctc-charts.test.mjs  chart parsing/normalization/cache/fallback tests
  api.test.mjs       API CORS/validation/error tests
  vite-plugin.mjs    mounts API in Vite dev/preview
  ntes.test.mjs      parser/normalizer tests
  live-service.test.mjs  cache, staleness, sweep & fallback tests
server.mjs           standalone production server (static dist + API)
src/
  lib/engine.ts      timetable + live route engine (event-anchored interpolation)
  lib/hooks.ts       live feed, schedules, train run & station board hooks
  lib/live.ts        live/estimate/sim mode derivation + station aliases
  components/        MapView (MapLibre), ChartPanel (reservation chart), TopBar, TrainPanel, StationPanel, SearchBox, …
  lib/engine.test.ts / live.test.ts / format.test.ts
public/data/radar.json   open timetable dataset (5,083 trains, 8,697 stations)
scripts/build-data.mjs   rebuilds radar.json from open data
```

## 🛠️ Tech stack

React 19 · TypeScript 7 · Vite 8 · Tailwind CSS v4 · MapLibre GL JS 6 (Esri Canvas basemaps) · lucide-react · Fontsource variable fonts (Inter, Space Grotesk, JetBrains Mono) · Vitest 5 · Node.js ESM backend (no framework, no database, no API keys) · `node-awesome-tls` (in-process browser TLS/HTTP2 profiles) for IRCTC’s Akamai edge.

## 🌐 Deployment & configuration

The simplest all-in-one deployment is `npm run build && npm start`: `server.mjs` serves `dist/` and the live API from one origin (`:4173`). For hosting behind a proxy/container, set `PORT` and `HOST=0.0.0.0` (defaults to `127.0.0.1`). Browser geolocation requires HTTPS or `localhost`.

The SPA can also be hosted separately from the backend:

- **`VITE_API_BASE`** — backend origin for `/api/*` calls, e.g. `https://api.example.com` (default empty = same-origin relative `/api/*`). Cross-origin browser access is **off by default**; enable it on the backend with `CORS_ORIGINS` (comma-separated origins, or `*` for any). `OPTIONS` preflight is handled.
- **`VITE_BASE_PATH`** — public base path for subpath hosts such as GitHub Pages project sites, e.g. `/trainradar/` (default `/`). Vite rewrites asset/favicon URLs accordingly, and `server.mjs` honors the same `VITE_BASE_PATH`/`BASE_PATH` env (or `.env`) when serving `dist/`.
- **`CORS_ORIGINS`, rate limits & upstream caps** — per-IP (`API_RATE_LIMIT_PER_MIN`, `API_UPSTREAM_RATE_LIMIT_PER_MIN`), global (`API_GLOBAL_RATE_LIMIT_PER_MIN`) and concurrent upstream caps (`API_UPSTREAM_CONCURRENCY`) protect the backend/NTES from abuse; set `TRUST_PROXY=1` behind a reverse proxy so `X-Forwarded-For` is used. Responses are gzip-compressed in production, and `/api/health` no longer exposes filesystem paths or raw errors. IRCTC chart requests share the upstream caps; `IRCTC_CHARTS_BASE_URL`, `IRCTC_BOOTSTRAP_URL`, `IRCTC_TIMEOUT_MS`, `IRCTC_ATTEMPT_TIMEOUT_MS`, `IRCTC_PACING_MS`, `IRCTC_MAX_ATTEMPTS` and `IRCTC_TRANSPORT` (`auto` | `tls` | `native`) tune the chart client, and `IRCTC_COOKIE` is an optional override. Cookies are dynamic by default: the transport bootstraps them from the public `/online-charts/` page and refreshes them automatically on 401/403, keeping renewed values in memory. The browser-fingerprint transport is an npm dependency (`node-awesome-tls`); its native TLS library is downloaded once on first use, and without it the client falls back to native fetch (which still bootstraps and refreshes page cookies). IRCTC holds plain HTTP clients and blocks many cloud/datacenter IPs — run locally/residentially for charts.
- The timetable dataset (`public/data/radar.json`) is copied into the static build, so the frontend still works without the backend and falls back to a labelled timetable estimate.

`.env.example` documents both client and server variables (`.env` is loaded by `npm run dev`/`preview` and `server.mjs`; shell env wins). The API is unauthenticated and read-only; for public internet exposure, put it behind a reverse proxy/CDN with caching and additional rate limiting to protect the upstream NTES endpoint.

## ⚠️ Disclaimer & limitation of liability

TrainRadar is an independent, unofficial project. It is **not affiliated with, endorsed by, or connected to Indian Railways, IRCTC, CRIS, NTES or any government body**.

The app aggregates data from third-party and official public sources and estimates positions between station reports. Device-based location and onboard GPS are supplied by your own browser/device and may also be inaccurate. Data can be incomplete, delayed, outdated, misclassified, unavailable, or contain errors or inconsistencies (including train identities, routes, timings, delays, platforms, coach positions and station boards).

**This software and all data are provided “as is”, without warranty of any kind. You use TrainRadar entirely at your own risk. We are not responsible or liable for any inconsistencies, data issues, inaccuracies, service interruptions, losses or damages arising from the use of, or reliance on, this app or its data.** Do not rely on TrainRadar as your sole source for travel decisions — always confirm with official Indian Railways sources.

## 🗺️ Data & attribution

- **Live running status, schedules, station boards:** Indian Railways **NTES / CRIS** (`enquiry.indianrail.gov.in`) via its public mobile endpoint — the official source behind IRCTC's live running status. (The NTES/CRIS endpoint is used directly.)
- **Reservation charts / vacant berths:** IRCTC **Online Charts** (`www.irctc.co.in/online-charts`) public reservation-chart service (coach composition, vacant berths, berth occupancy segments; no passenger personal data).
- **Offline timetable & station coordinates:** Indian Railway Data (`prasenjit-27/Indian-Railway-Data`, MIT), derived from DataMeet open Indian Railways datasets; supplemented with auto-refreshed NTES train schedules for newer/changed services.
- **Basemap:** Esri Canvas `World_Dark_Gray_Base` / `World_Light_Gray_Base` with label overlays, and Esri `World_Imagery` satellite with `World_Boundaries_and_Places` labels — © Esri, HERE, Garmin, Maxar, Earthstar Geographics, © OpenStreetMap contributors. Satellite follow zoom/tilt is an approximate view around the interpolated train position, not a live camera.

No API keys, accounts or paid feeds are required.

---

<p align="center">
  <sub>Built for train watchers, map nerds and anyone who has ever waited on a platform wondering “where is my train?”</sub><br/>
  <b>If TrainRadar is useful to you, consider giving it a ⭐!</b>
</p>
