import { defineConfig } from 'vitest/config';
import { loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { liveApiPlugin } from './server/vite-plugin.mjs';

function normalizeBasePath(value) {
  let base = String(value || '/').trim();
  if (!base || base === '/') return '/';
  if (!base.startsWith('/')) base = `/${base}`;
  if (!base.endsWith('/')) base = `${base}/`;
  return base;
}

const SERVER_ENV_KEYS = [
  'PORT',
  'HOST',
  'DIST_DIR',
  'RADAR_DATA_PATH',
  'LIVE_CACHE_PATH',
  'CORS_ORIGINS',
  'TRUST_PROXY',
  'API_RATE_LIMIT_PER_MIN',
  'API_UPSTREAM_RATE_LIMIT_PER_MIN',
  'API_GLOBAL_RATE_LIMIT_PER_MIN',
  'API_UPSTREAM_CONCURRENCY',
  'NTES_ENDPOINT',
  'NTES_USER_AGENT',
  'NTES_CONCURRENCY',
  'NTES_TIMEOUT_MS',
  'NTES_SWEEP_PAUSE_MS',
  'NTES_SWEEP_DEADLINE_MS',
  'NTES_SCHEDULE_CONCURRENCY',
  'NTES_SCHEDULE_BATCH',
  'NTES_SCHEDULES_CACHE_PATH',
  'IRCTC_CHARTS_BASE_URL',
  'IRCTC_COOKIE',
  'IRCTC_TIMEOUT_MS',
  'IRCTC_TRANSPORT',
  'IRCTC_BOOTSTRAP_URL',
  'IRCTC_ATTEMPT_TIMEOUT_MS',
  'IRCTC_PACING_MS',
  'IRCTC_MAX_ATTEMPTS',
  'TIMETABLE_REFRESH_INTERVAL_MS',
  'TIMETABLE_REFRESH_INCLUDE_LOCAL',
  'TIMETABLE_REFRESH_CONCURRENCY',
  'TIMETABLE_REFRESH',
  'TIMETABLE_CACHE_PATH',
];

export default defineConfig(({ mode }) => {
  // Load both VITE_* client config and server-side env from .env for dev/preview.
  const env = loadEnv(mode, process.cwd(), '');
  for (const key of SERVER_ENV_KEYS) {
    if (env[key] !== undefined && process.env[key] === undefined) process.env[key] = env[key];
  }
  return {
    // Public base path for subpath hosts (e.g. VITE_BASE_PATH=/trainradar/ for GitHub Pages).
    base: normalizeBasePath(env.VITE_BASE_PATH),
    plugins: [react(), tailwindcss(), liveApiPlugin()],
    // MapLibre GL JS is a single ~1.1 MB third-party chunk loaded lazily via React.lazy.
    build: { chunkSizeWarningLimit: 1200 },
    server: { host: '127.0.0.1', port: 5173 },
    preview: { host: '127.0.0.1', port: 4173 },
    test: {
      environment: 'node',
      include: ['src/**/*.test.ts', 'server/**/*.test.mjs'],
    },
  };
});
