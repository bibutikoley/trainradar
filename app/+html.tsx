import { ScrollViewStyleReset } from 'expo-router/html';

export default function Root({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta httpEquiv="X-UA-Compatible" content="IE=edge" />
        <meta name="viewport" content="width=device-width, initial-scale=1, shrink-to-fit=no, viewport-fit=cover" />
        <meta name="theme-color" content="#05070d" />
        <meta name="description" content="TrainRadar India — live flight-radar-style map of trains running across Indian Railways, powered by official NTES/CRIS status." />
        <title>TrainRadar India — Live Train Map</title>
        <link rel="stylesheet" href="/vendor/maplibre-gl.css" />
        <ScrollViewStyleReset />
        <style
          dangerouslySetInnerHTML={{
            __html: `
html, body, #root { height: 100%; background: #05070d; }
body { margin: 0; overflow: hidden; -webkit-font-smoothing: antialiased; -moz-osx-font-smoothing: grayscale; }
#root { display: flex; flex-direction: column; }
#root > div { flex: 1; min-height: 0; }
::selection { background: rgba(232,121,249,0.35); }
::-webkit-scrollbar { width: 8px; height: 8px; }
::-webkit-scrollbar-track { background: transparent; }
::-webkit-scrollbar-thumb { background: rgba(255,255,255,0.14); border-radius: 8px; }
::-webkit-scrollbar-thumb:hover { background: rgba(255,255,255,0.24); }
.maplibregl-map { font-family: Inter, system-ui, sans-serif; }
.maplibregl-canvas { outline: none; }

/* Selected-train DOM marker (web map) */
.selected-marker { --sm-color: #e879f9; position: relative; display: grid; place-items: center; width: 46px; height: 46px; pointer-events: none; }
.selected-marker .sm-arrow { position: relative; z-index: 2; display: grid; place-items: center; width: 30px; height: 30px; filter: drop-shadow(0 3px 9px rgba(0,0,0,0.8)); }
.selected-marker .sm-arrow svg { width: 100%; height: 100%; overflow: visible; }
.selected-marker .sm-arrow svg path { fill: #fff; stroke: #05070d; stroke-width: 1.7; stroke-linejoin: round; }
.selected-marker .sm-ring { position: absolute; inset: 0; border-radius: 9999px; border: 1.5px solid var(--sm-color); opacity: 0; animation: sm-pulse 2.4s cubic-bezier(0.2,0.6,0.3,1) infinite; }
.selected-marker .sm-ring-delay { animation-delay: 1.2s; }
@keyframes sm-pulse { 0% { transform: scale(0.32); opacity: 0.95; } 70% { opacity: 0.15; } 100% { transform: scale(1.08); opacity: 0; } }

/* Selected-station DOM marker (web map) */
.station-marker { position: relative; display: grid; place-items: center; width: 34px; height: 34px; pointer-events: none; }
.station-marker::before { content: ''; position: absolute; inset: 5px; border-radius: 9999px; border: 1.5px solid rgba(232,121,249,0.65); background: rgba(232,121,249,0.12); animation: station-pulse 2.2s ease-out infinite; }
.station-marker::after { content: ''; position: relative; z-index: 1; width: 11px; height: 11px; border-radius: 9999px; background: #e879f9; border: 2px solid #0b1020; box-shadow: 0 0 16px rgba(232,121,249,0.9); }
@keyframes station-pulse { 0% { transform: scale(0.55); opacity: 0.9; } 100% { transform: scale(1.15); opacity: 0; } }
`,
          }}
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
