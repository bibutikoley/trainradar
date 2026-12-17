<p align="center">
  <img src="assets/icon.svg" width="92" height="92" alt="TrainRadar icon" />
</p>

<h1 align="center">TrainRadar India</h1>

<p align="center">
  <b>A flight-radar-style live map of every train running across Indian Railways — now as dedicated web, iOS and Android apps from one Expo codebase.</b><br/>
  Powered by official <b>NTES / CRIS</b> live running status · 5,000+ timetables · 8,697 stations · no API keys
</p>

<p align="center">
  <img alt="Expo SDK 58" src="https://img.shields.io/badge/Expo%20SDK-58-000020?style=for-the-badge&logo=expo&logoColor=white" />
  <img alt="React Native 0.88" src="https://img.shields.io/badge/React%20Native-0.88-61dafb?style=for-the-badge&logo=react&logoColor=0b101d" />
  <img alt="Web iOS Android" src="https://img.shields.io/badge/Web%20%2B%20iOS%20%2B%20Android-one%20codebase-a855f7?style=for-the-badge" />
  <img alt="MapLibre" src="https://img.shields.io/badge/MapLibre-GL%20JS%20%2B%20Native-38bdf8?style=for-the-badge" />
  <img alt="51 tests passing" src="https://img.shields.io/badge/tests-51%20passing-22c55e?style=for-the-badge&logo=vitest&logoColor=white" />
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

- 🛰️ **Truly live fleet** — sweeps NTES for all 5,083 trains in the dataset every ~45 s and shows only verified running trains (typically ~700–800 at a time), filtering out days-old ghost instances.
- 🗺️ **Live positions anchored to real NTES reports** — each marker is anchored to NTES's last reported station event (arrived / departed + time + delay) and interpolated along the train's **current NTES timetable leg** to the next actual halt.
- 🚆 **Official current NTES routes, schedules & names** — live trains use NTES's own timetable (major halts + WTT points) and identity, not the older open dataset, so renamed stations and current schedules are handled accurately.
- 📋 **Rich train detail** — NTES delay, last reported station & age, expected next stop, journey progress, next platform, full coach order, NTES update notes, and a stop timeline with NTES actual/expected times and delay badges.
- 🏙️ **Live NTES station boards** — next 4 hours of arrivals & departures with expected times, platforms, delays, cancellations, diverted flags, at-platform state, and “NTES only” local trains/specials not in the timetable dataset.
- 📍 **My location & onboard GPS (opt-in)** — blue dot with accuracy circle, nearest running trains & stations, and use your device’s GPS as the actual live position of the train you are travelling on. Local-only; nothing is uploaded.
- 🔍 **Search that finds live trains** — by number, name (including official NTES live names), station or code; running trains and live matches rank first.
- ⏳ **Time travel (`SIM`)** — jump to any IST date & time or nudge ±1h / ±6h to replay the published open timetable, clearly labelled as simulation.
- 🎥 **Follow mode, fleet layers, deep links, dark/light basemaps, responsive web layout + native mobile bottom sheets** — `?train=12951` and `?station=NDLS` links are shareable on web.
- 📱 **Dedicated native apps** — Expo Router app for iOS and Android with the same live data engine, native MapLibre map, expo-location permissions and bottom-sheet UI.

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

Requires **Node 20+** (developed on Node 26) and internet access for NTES + map tiles.

```bash
npm install
npm run dev        # starts the live API on :4173 + Expo web on :8081
```

Open **http://localhost:8081** for the Expo web app. The backend dev server runs on `http://127.0.0.1:4173` (API + dataset with CORS enabled).

| Script | What it does |
| --- | --- |
| `npm run dev` | Runs the Node live API (`:4173`) and Expo web (`:8081`) together |
| `npm run api` | Live backend only (`API_ONLY=1 PORT=4173 node server.mjs`) |
| `npm run web` | Expo web dev server (expects the API on `:4173`) |
| `npm run ios` / `npm run android` | Launch the native app on iOS Simulator / Android Emulator |
| `npm start` | Plain `expo start` (choose web / iOS / Android) |
| `npm run build` | Static Expo web export to `dist/` |
| `npm run build:native` | Bundle JS for iOS + Android (`expo export`) |
| `npm run serve` | Production Node server: serves `dist/` **and** the live API on `:4173` |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | Vitest suite — IST maths, engine, NTES parsers, live interpolation, GPS snapping, boards, search (51 tests) |
| `npm run data` | Rebuild `public/data/radar.json` from the open timetable dataset (needs network) |

For a production web build served by the Node backend:

```bash
npm run build && npm run serve     # → http://127.0.0.1:4173
```

> **First run:** the live service starts with a full NTES fleet sweep (~40 s) and prefetches current schedules for active trains. Until that finishes the UI shows a clearly labelled timetable estimate. Subsequent runs load `.cache/` instantly.

## 📱 Running the native apps

Native maps use **`@maplibre/maplibre-react-native`**, a native module, so the app needs a **development build / EAS build** (it does not run inside Expo Go).

```bash
# iOS simulator (Mac with Xcode) — prebuilds ios/ and runs the dev client
npm run ios

# Android emulator
npm run android

# Or build installable apps with EAS
npx eas-cli build --profile preview --platform ios
npx eas-cli build --profile preview --platform android
```

- `eas.json` includes `development` (dev client), `preview` and `production` profiles.
- On the **iOS simulator** the API defaults to `http://127.0.0.1:4173`; on the **Android emulator** to `http://10.0.2.2:4173`.
- On a **physical phone**, set the backend URL to your computer’s LAN IP (both on the same Wi-Fi) in `.env` or inline:

  ```bash
  EXPO_PUBLIC_API_BASE=http://192.168.1.20:4173 npm run ios
  ```

  See `.env.example`. The backend listens on loopback by default for dev; start it on your LAN when testing a physical device:
  ```bash
  HOST=0.0.0.0 API_ONLY=1 PORT=4173 node server.mjs
  ```
- For a hosted backend set `EXPO_PUBLIC_API_BASE=https://your-backend.example.com` (HTTPS is required for device geolocation).

### Device location & permissions

- **Web:** the browser asks for location permission; the blue dot + accuracy circle and “Near you” panel appear after a fix. Web geolocation requires **HTTPS or `localhost`**.
- **iOS/Android:** `expo-location` requests foreground location access with the permission text in `app.json`. Nothing is uploaded or shared; fixes stay in memory for the session.
- **Onboard GPS:** in a live train’s panel tap **Use GPS** to snap that train’s marker/progress to your device’s actual coordinates (`GPS · YOUR DEVICE`). Only use it while genuinely travelling on that train; tap **Stop** to return to the NTES-interpolated estimate.

## 🧠 How it works

```mermaid
flowchart LR
    subgraph IR["Indian Railways · NTES / CRIS"]
        GI["GetTrainInstance: live position events"]
        FR["ShowFullRunJson: current schedules & run details"]
        SB["TrainsAtStationJson: station boards"]
    end

    subgraph BE["Node live backend (shared by web + mobile)"]
        SW["Fleet sweep every ~45 s: 5,083 trains"]
        SC["Schedule prefetch + disk caches"]
        API["/api/live · /api/schedules · /api/train/:no · /api/station/:code · /data/radar.json"]
    end

    subgraph FE["Expo Router app (iOS · Android · Web)"]
        ENG["Shared core engine: event-anchored interpolation"]
        WEB["Web map: MapLibre GL JS"]
        NAT["Native map: MapLibre React Native"]
    end

    GI --> SW --> API
    FR --> SC --> API
    SB --> API
    API --> ENG --> WEB
    API --> ENG --> NAT
```

1. **Fleet sweep** — the backend calls `GetTrainInstance` for every train in the dataset. An instance counts as live only when `trainStatus = 1` (departed, not yet arrived), its position event parses and is fresh (≤ 12 h old), and it is not reported at the destination.
2. **Current schedules** — active trains get a `ShowFullRunJson` schedule fetch, flattened into major halts + nested `WTTSTNS` passing points, cached in `.cache/ntes-schedules.json` (24 h). The live set is served by `/api/live`; schedules are versioned and served by `/api/schedules`.
3. **Event-anchored interpolation** — the shared TypeScript core resolves the reported station on the train's NTES route, sits at the halt for its scheduled halt time after an `AR` event, then interpolates along the route polyline to the **next actual halt** using the current NTES leg duration and reported event time. Overdue reports clamp at the next halt; off-route/diverted reports are omitted rather than guessed.
4. **On-demand detail** — selecting a live train fetches fresh run detail (ETAs, platforms, coach order, NTES delay/update text) and overlays it on the schedule timeline. Station panels fetch live NTES boards with short TTL caches.
5. **Offline / SIM fallback** — the open timetable dataset (`public/data/radar.json`) powers time-travel replay and the labelled estimate shown when the live API is unavailable.

### API routes (Node backend)

| Route | Purpose |
| --- | --- |
| `GET /api/live` | Verified running fleet + sync metadata (`scheduleVersion`, sweep stats, stale flag) |
| `GET /api/schedules` | Current NTES schedules for active trains |
| `GET /api/train/:no?startDate=DD-Mon-YYYY` | Normalized NTES full-run detail for a train |
| `GET /api/station/:code?hours=4&name=...` | Normalized NTES live station board |
| `GET /api/health` | Sweep state, schedule cache state, service config |
| `GET /data/radar.json` | Open timetable + station coordinates dataset (CORS enabled for native/web dev) |

## 🏗️ Project structure

```text
app/
  _layout.tsx          Expo Router root layout (fonts, SafeAreaProvider, splash)
  index.tsx            Main radar screen (web + native orchestration)
  +html.tsx            HTML template for web static rendering (optional)
src/
  api.ts               API base URL + fetch helpers (web + native)
  hooks.ts             Live feed, schedules, train run, station board, expo-location
  theme.ts             Design tokens (colours, fonts, shadows)
  core/                Platform-agnostic TypeScript core:
    engine.ts            timetable + live route engine + device GPS snapping
    live.ts              live/estimate/sim mode derivation + station aliases
    search.ts, format.ts, geo.ts, categories.ts, basemaps.ts, types.ts
    engine.test.ts, live.test.ts
  components/
    RadarMap.tsx         Native MapLibre map (GeoJSON layers, camera, markers)
    RadarMap.web.tsx     Web MapLibre GL JS map (arrows, routes, DOM markers)
    TopBar, FiltersPanel, MapControls, SearchOverlay, TimeTravelModal,
    TrainPanel, StationPanel, NearbyPanel, LoadingScreen, BrandMark
  webSetup.ts          Web-only global CSS + MapLibre stylesheet injection
server/
  ntes.mjs             NTES/CRIS client, AES envelope, parsers & normalizers
  live-service.mjs     fleet sweep, schedule prefetch, caches, API data layer
  api.mjs              /api/* routes (CORS enabled)
  ntes.test.mjs        parser/normalizer tests
server.mjs             standalone production server (static dist + API + dataset)
public/
  data/radar.json      open timetable dataset (5,083 trains, 8,697 stations)
  vendor/              MapLibre GL JS worker + CSS for web
assets/                app icon, adaptive icon, splash, favicon, screenshots
scripts/build-data.mjs rebuilds radar.json from open data
eas.json               EAS build profiles (development / preview / production)
```

## 🛠️ Tech stack

**Expo SDK 58** · **Expo Router** · **React Native 0.88** · **React 19** · **TypeScript 6** · **react-native-web** · **MapLibre GL JS 6** (web) + **@maplibre/maplibre-react-native 11** (iOS/Android) · **expo-location** · **lucide-react-native** · **@expo-google-fonts** (Inter, Space Grotesk, JetBrains Mono) · **Vitest 5** · Node.js ESM backend (no framework, no database, no API keys).

## ⚡ Accuracy: what is live and what is estimated

> **Live ≠ GPS.** Indian Railways does not publish live GPS positions. TrainRadar only plots trains NTES confirms are running, but between NTES station reports the marker is interpolated along the timetable leg. The UI always shows the NTES last report, its age and the data source (`LIVE · NTES`, `SYNCING NTES`, `ESTIMATE`, `SIM · TIMETABLE`).

- **Running set & routes:** official NTES (`GetTrainInstance` + current `ShowFullRunJson` schedules) — live mode shows `LIVE · NTES`.
- **Device GPS:** opt-in positions come from your own device and are clearly marked `GPS · YOUR DEVICE`; they override only that train’s marker/progress and are never uploaded.
- **Delays:** NTES-reported delay; when the fleet position text omits a delay suffix it is treated as unknown rather than “on time”, and the selected-train panel fills in the official NTES `LDEL` delay.
- **Stop timelines:** NTES actual/expected times and delay badges on NTES halts; minor WTT points show the current NTES schedule shifted by the interpolated delay.
- **Station boards:** NTES expected times (schedule + NTES delay), platforms, coach order, cancellation/divert flags; falls back to a labelled timetable estimate if NTES has no board for a code.
- **Diverted trains** reporting outside their scheduled WTT route are omitted (~2% of the live set) because their diverted path geometry is unavailable.
- **Open dataset caveat:** the open timetable dataset is stale in places and has some mismatched number→route pairings — which is why live mode uses NTES identity/schedules and only uses the open dataset for station coordinates, search, offline/SIM mode and fallback.
- **NTES endpoint:** public but undocumented mobile API; failed requests are retried and the last good state is kept flagged stale if upstream fails.

## ⚠️ Disclaimer & limitation of liability

TrainRadar is an independent, unofficial project. It is **not affiliated with, endorsed by, or connected to Indian Railways, IRCTC, CRIS, NTES or any government body**.

The app aggregates data from third-party and official public sources and estimates positions between station reports. Device-based location and onboard GPS are supplied by your own browser/device and may also be inaccurate. Data can be incomplete, delayed, outdated, misclassified, unavailable, or contain errors or inconsistencies (including train identities, routes, timings, delays, platforms, coach positions and station boards).

**This software and all data are provided “as is”, without warranty of any kind. You use TrainRadar entirely at your own risk. We are not responsible or liable for any inconsistencies, data issues, inaccuracies, service interruptions, losses or damages arising from the use of, or reliance on, this app or its data.** Do not rely on TrainRadar as your sole source for travel decisions — always confirm with official Indian Railways sources.

## 🗺️ Data & attribution

- **Live running status, schedules, station boards:** Indian Railways **NTES / CRIS** (`enquiry.indianrail.gov.in`) via its public mobile endpoint — the official source behind IRCTC's live running status. (`irctc.co.in` was unreachable from the build environment, so the NTES/CRIS endpoint is used directly.)
- **Offline timetable & station coordinates:** Indian Railway Data (`prasenjit-27/Indian-Railway-Data`, MIT), derived from DataMeet open Indian Railways datasets.
- **Basemap:** Esri Canvas `World_Dark_Gray_Base` / `World_Light_Gray_Base` with label overlays — © Esri, HERE, Garmin, © OpenStreetMap contributors.

No API keys, accounts or paid feeds are required.

---

<p align="center">
  <sub>Built for train watchers, map nerds and anyone who has ever waited on a platform wondering “where is my train?”</sub><br/>
  <b>If TrainRadar is useful to you, consider giving it a ⭐!</b>
</p>
