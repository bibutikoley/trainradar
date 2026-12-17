<img src="assets/icon.svg" width="64" height="64" alt="TrainRadar icon">

# TrainRadar India

A flight-radar-style live map of **trains running across the Indian Railways network right now**, built with React, MapLibre GL JS, and official **Indian Railways NTES (CRIS)** live running-status data.

> **Live vs estimate.** In normal mode TrainRadar only plots trains that NTES confirms are currently running, anchored to NTES's last reported station event and interpolated along the train's **current NTES timetable** leg. Positions, speeds and ETAs are still interpolated between station reports — Indian Railways does not publish GPS positions — so treat map positions as accurate-to-the-leg estimates, not exact track locations. If the live API is unavailable (or during time travel), the app clearly labels a timetable-estimate/simulation mode.

## What it does

- **Live fleet on one map** — arrows coloured by fleet (Premium, Superfast, Express & Mail, Passenger & Local), rotated to travel direction and sized by zoom, updated every second. The header shows `LIVE · NTES`, active count and sync age; stale/fallback states are flagged.
- **NTES-verified running trains only** — the backend sweeps NTES `GetTrainInstance` for every train in the timetable dataset, keeps only instances with `trainStatus = 1` (departed, not yet arrived) and a fresh position event, and discards stale/ghost instances and trains that are not running.
- **Official current NTES route & schedule for live trains** — live trains are drawn on their current NTES schedule (major halts + WTT points, fetched via `ShowFullRunJson` and cached), not the older open timetable. This matters because the open dataset has stale timings and even mismatched number→route pairings for some trains; live mode shows the NTES name/route (e.g. an official `CSMT DHULE EXP` instead of a stale pairing) and search matches NTES names too.
- **Train panel** — live status (en route / halted), NTES delay, last reported station event and how long ago it was reported, next halt and expected arrival, speed, covered distance, journey progress. A background on-demand `ShowFullRunJson` call adds NTES run details: last-update text, next platform, coach order, NTES delay, and stop-level actual/expected times and delays in the timeline. Minor WTT points show the current NTES schedule shifted by the interpolated delay.
- **Live station boards** — station panel fetches NTES `TrainsAtStationJson` for the next 4 hours: expected times (from NTES delays), platform, delay badges, cancellation/divert flags, at-platform state, NTES-only locals/specials not in the timetable dataset, and live coach order where available. Falls back to a clearly labelled timetable estimate if NTES has no board for the code.
- **Follow mode** — selected running trains stay centred as the camera glides with them; drag the map to stop following.
- **Time travel (`SIM`)** — popover on the clock jumps to any IST date & time or nudges −6h / −1h / +1h / +6h. This replays the published open timetable (not live NTES data) and is labelled `SIM · TIMETABLE`.
- **Search** — train numbers, names (including official NTES live names), station codes and names; running trains rank first; `↑` `↓` `Enter` `Esc`, `⌘K` / `Ctrl+K` to focus.
- **Shareable deep links** — `?train=12951` and `?station=NDLS` stay in sync with the selection.
- **Fleet layers, dark/light Esri Canvas basemaps, responsive layouts** — desktop side panels, tablet/phone bottom sheet, compact header search on small screens.

## Run it

Requires Node 20+ (developed on Node 26) and internet access for NTES + map tiles.

```bash
npm install
npm run dev        # Vite dev server + live API middleware → http://127.0.0.1:5173
```

| Script | What it does |
| --- | --- |
| `npm run dev` | Vite dev server; `/api/*` is served by the bundled live-service middleware |
| `npm run build` | Type-check (`tsc --noEmit`) + production build to `dist/` |
| `npm start` | Standalone production server (`server.mjs`): serves `dist/` **and** the live API on http://127.0.0.1:4173 (run `npm run build` first) |
| `npm run preview` | Vite preview server on http://127.0.0.1:4173 (also mounts the live API middleware) |
| `npm test` | Vitest unit tests (IST maths, timetable engine, live NTES parsers, live interpolation, station boards, search) |
| `npm run data` | Rebuild `public/data/radar.json` from upstream open data (needs network; caches in `.cache/`) |

The live API runs in-process in dev/preview/standalone server. A purely static deployment without the backend still works: the UI detects `/api/live` is unreachable and falls back to a clearly labelled timetable estimate.

### Live service behaviour & caches

- **Fleet sweep:** every ~45 s the service queries `GetTrainInstance` for all 5,083 trains in `public/data/radar.json` (concurrency 8, ~40 s, 0 errors in testing) and atomically swaps the live set. Currently-active trains are queried first each cycle. Last good state is persisted to `.cache/live-state.json` for instant startup (served immediately, flagged stale until the first new sweep finishes).
- **NTES schedule prefetch:** after each sweep, active trains missing a schedule (or older than 24 h) are queued for `ShowFullRunJson`; each response is flattened into major halts + nested `WTTSTNS` WTT points with offsets relative to origin departure, stored in memory and persisted to `.cache/ntes-schedules.json` (~4 MB for ~700 active trains). The schedule set is versioned and served by `/api/schedules`.
- **On-demand caches:** `/api/train/:no` (full-run detail, ~20 s TTL), `/api/station/:code` (station board, ~40 s TTL), in-flight request dedupe.
- **Tunables:** `NTES_CONCURRENCY`, `NTES_TIMEOUT_MS`, `NTES_SWEEP_PAUSE_MS`, `NTES_SCHEDULE_CONCURRENCY`, `NTES_SCHEDULE_BATCH`, `LIVE_CACHE_PATH`, `NTES_SCHEDULES_CACHE_PATH`, `RADAR_DATA_PATH`, `PORT`, `HOST`.
- **API routes:** `GET /api/live`, `GET /api/schedules`, `GET /api/train/:no?startDate=DD-Mon-YYYY`, `GET /api/station/:code?hours=4&name=...`, `GET /api/health`.

## Keyboard shortcuts

| Key | Action |
| --- | --- |
| `⌘K` / `Ctrl+K` | Focus search |
| `↑` / `↓` | Move through search results |
| `Enter` | Open highlighted search result |
| `Esc` | Close search / time-travel popover / open train or station panel (ignored inside inputs) |

## How the live radar works

1. **NTES client (`server/ntes.mjs`)** — talks to the official Indian Railways NTES mobile API at `https://enquiry.indianrail.gov.in/crisns/AppServAnd` (`service=TrainRunningMob`), wrapping requests in the mobile app's AES-128-CBC `jsonIn` envelope. No API key or account is needed. Parsers cover position text (`Departed from X(CODE) at HH:MM DD-Mon (Delay: HH:MM)` / `(On Time)` / omitted delay → unknown), full runs, current schedules (flattened WTT stops with halt flags), and station boards (expected times computed from schedule + NTES delay, verified to match NTES's own ETA/ETD fields).
2. **Live service (`server/live-service.mjs`)** — sweeps instances, selects active runs, prefetches NTES schedules, persists caches, serves API endpoints. An instance counts as live only if `trainStatus = 1`, its position event is parseable and no older than 12 h (NTES can leave days-old "running" instances behind), and not in the future beyond 60 min. If several candidates exist, the freshest event wins.
3. **Client engine (`src/lib/engine.ts`)** — `RadarEngine.liveSnapshot(feed, nowMs, schedules)`:
   - looks up the train's official NTES schedule and resolves the reported event station (exact code, or renamed station alias such as `CSMT→CSTM`, `VGLJ→JHS`, `RKMP→HBJ`);
   - finds the next **actual halt** (NTES major stop, not a WTT passing point) after the event;
   - during a reported arrival (`AR`) it sits at the station for the scheduled halt duration, then moves; during/after departure (`DR`/`AR`) it interpolates linearly along the route polyline between mapped station coordinates using the schedule leg duration, anchored to the NTES event time (so reported delays automatically shift the position and expected arrival);
   - clamps overdue reports at the next halt until NTES updates, omits trains reported at their destination, and **drops trains whose event cannot be resolved on their route** (currently diverted trains reporting at off-schedule stations) instead of guessing;
   - `snapshot(nowMs)` remains the open-timetable replay used for `SIM` and the pre-sync / API-failure fallback.
4. **UI (`src/components/*`)** — TopBar (brand, search, LIVE/SYNCING/ESTIMATE/SIM status, counts, IST clock + time travel), FiltersPanel / CategoryStrip, TrainPanel (live card, NTES run detail, own status-coloured timeline for NTES route + halts), StationPanel (NTES live board + fallback), MapView (arrow layer, live route/remaining/travelled polyline from the active route, follow camera, live tooltip). `useLiveFeed` polls `/api/live` every 10 s; `useLiveSchedules` fetches `/api/schedules` whenever the schedule version changes; the map clock ticks every second.

## Data & attribution

- **Live running status, schedules, station boards:** Indian Railways **NTES / CRIS** (`enquiry.indianrail.gov.in`), accessed through its public mobile app endpoint. This is the official source behind IRCTC's live running status. `https://www.irctc.co.in` itself was unreachable from the build environment (connection/HTTP2 failures), so the NTES/CRIS endpoint is used directly.
- **Offline timetable & station coordinates:** Indian Railway Data (`prasenjit-27/Indian-Railway-Data`, MIT), derived from DataMeet open Indian Railways datasets — `public/data/radar.json` (~6 MB, 5,083 trains, 8,697 stations). Used for offline/SIM mode, search, station coordinates, and fallback.
- **Basemap:** Esri Canvas `World_Dark_Gray_Base` / `World_Light_Gray_Base` with label overlays: © Esri, HERE, Garmin, © OpenStreetMap contributors.
- No API keys, accounts or paid feeds are required.

## Accuracy notes & limitations

- **Not GPS.** NTES reports station events (arrival/departure/“departed from”) and delays; between reports the position is interpolated along the timetable leg. A train can sit slightly off the actual track because route geometry is straight lines between station coordinates, and minor route points without coordinates are bridged.
- **Report lag.** NTES position updates can trail the real train by minutes; when a report becomes overdue the marker is held at the next halt until the next report arrives. The live card always shows the NTES last report and its age.
- **Delay can be unknown in the fleet feed.** NTES sometimes omits the delay suffix on `GetTrainInstance` position text (common at non-halting report points); it is treated as unknown (`delay n/a` / omitted badge), not as “on time”. The selected train's detail panel fills in the official `LDEL` delay from `ShowFullRunJson` when it loads.
- **Schedules are current NTES values** for live trains; the open dataset's timetables can be stale or mis-paired, so they are not used for live routes when NTES data is available. A route-verified timetable fallback exists only if the schedule set is temporarily unavailable.
- **Diverted trains** whose reports fall at stations outside their scheduled WTT route (e.g. “[Train is Diverted between …]”) are omitted from the live map because their diverted path geometry is not available; ~2% of the live set during testing.
- **Inactive/ghost instances** are filtered by `trainStatus`, freshness and event plausibility; a train reported at its destination is removed even if NTES still lists it as status 1 briefly.
- **Station codes:** NTES uses renamed codes for some major stations (`CSMT`, `MMCT`, `PRYJ`, `VGLJ`, `DDU`, `AY`, `RKMP`); a small alias table maps them to the open dataset's station codes. A few brand-new minor stations are not in the coordinates database and are skipped/held.
- **Offline/SIM timetable**: running-day masks, specials and real cancellations in the open dataset may not match today's actual operations — that mode is explicitly labelled estimate/simulation.
- **Unofficial endpoint:** the NTES mobile API is public but undocumented and its envelope/fields may change; the service retries failed requests and keeps the last good live state flagged stale if upstream fails.

## Tech

Vite 8 · React 19 · TypeScript 7 · Tailwind CSS v4 · MapLibre GL JS 6 · lucide-react · Fontsource variable fonts (Inter, Space Grotesk, JetBrains Mono) · Vitest 5 · Node `http` server + NTES/CRIS client.
