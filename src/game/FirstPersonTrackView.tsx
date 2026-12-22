import { useEffect, useRef } from 'react';
import type { BasemapKey } from '../lib/types';
import type { GameHudSnapshot } from './types';

interface FirstPersonTrackViewProps {
  hud: GameHudSnapshot;
  basemap: BasemapKey;
  rain: boolean;
}

const CAT_COLORS: Record<string, { body: string; stripe: string }> = {
  premium: { body: '#d97706', stripe: '#fde68a' },
  superfast: { body: '#0284c7', stripe: '#e0f2fe' },
  express: { body: '#059669', stripe: '#a7f3d0' },
  passenger: { body: '#7c3aed', stripe: '#ddd6fe' },
};

interface Star {
  x: number;
  y: number;
  r: number;
  a: number;
}

function makeStars(count: number): Star[] {
  const out: Star[] = [];
  let s = 1337;
  const rnd = () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
  for (let i = 0; i < count; i++) {
    out.push({ x: rnd(), y: rnd() * 0.44, r: 0.7 + rnd() * 1.4, a: 0.35 + rnd() * 0.6 });
  }
  return out;
}

const STARS = makeStars(75);

/**
 * 60fps procedural pseudo-3D Indian Railways track view synced to live GameSimulation state:
 * curves from upcoming junction turnDeg, OHE catenary portals, Kavach signal gantry,
 * approaching real station platform + yellow/black nameboard, oncoming AI trains, and headlamp beam.
 */
export function FirstPersonTrackView({ hud, basemap, rain }: FirstPersonTrackViewProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const hudRef = useRef(hud);
  hudRef.current = hud;
  const basemapRef = useRef(basemap);
  basemapRef.current = basemap;
  const rainRef = useRef(rain);
  rainRef.current = rain;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let raf = 0;
    let last = performance.now();
    let scrollZ = 0;
    let bobPhase = 0;
    let smoothCurve = 0;
    let ambientTrainZ = -1; // negative = none visible
    let ambientTrainTimer = 5;

    const draw = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;

      const h = hudRef.current;
      const isDark = basemapRef.current === 'dark';

      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const cw = Math.max(1, Math.round(rect.width * dpr));
      const ch = Math.max(1, Math.round(rect.height * dpr));
      if (canvas.width !== cw || canvas.height !== ch) {
        canvas.width = cw;
        canvas.height = ch;
      }

      const W = rect.width;
      const H = rect.height;
      const horizonY = H * 0.44;
      const speedNorm = h.speedKmh / 100;

      // Advance world scroll synced to real speed & timeScale
      const scrollSpeed = h.speedKmh * 0.24 * Math.min(2.2, 0.7 + h.timeScale * 0.3);
      scrollZ = (scrollZ + scrollSpeed * dt) % 1000;
      bobPhase += dt * (2.5 + Math.abs(speedNorm) * 11);

      // Determine smooth track curvature from selected outgoing branch
      const activeBranch = h.branches[h.selectedBranchIndex];
      const targetCurve = activeBranch
        ? Math.max(-1, Math.min(1, activeBranch.turnDeg / 85)) * (h.atStation ? 0.25 : h.distToNextKm < 22 ? 0.9 : 0.32)
        : 0;
      smoothCurve += (targetCurve - smoothCurve) * Math.min(1, dt * 1.8);

      // Subtle rail-joint bounce & hunting sway
      const bobY = Math.abs(h.speedKmh) > 2 ? Math.sin(bobPhase) * Math.min(3.5, Math.abs(speedNorm) * 2.2) : 0;
      const swayX = Math.abs(h.speedKmh) > 2 ? Math.cos(bobPhase * 0.48) * Math.min(4, Math.abs(speedNorm) * 2.4) : 0;
      const shakeX = h.screenShake > 0 ? Math.sin(now * 0.06) * 8 * h.screenShake : 0;
      const shakeY = h.screenShake > 0 ? Math.cos(now * 0.07) * 6 * h.screenShake : 0;

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.translate(shakeX + swayX, shakeY + bobY);

      // -------- SKY --------
      const sky = ctx.createLinearGradient(0, 0, 0, horizonY);
      if (isDark) {
        sky.addColorStop(0, '#040712');
        sky.addColorStop(0.55, '#0b1430');
        sky.addColorStop(1, '#1e294d');
      } else {
        sky.addColorStop(0, '#1e5b9c');
        sky.addColorStop(0.6, '#6ba8d8');
        sky.addColorStop(1, '#f5d8b2');
      }
      ctx.fillStyle = sky;
      ctx.fillRect(-16, -16, W + 32, horizonY + 24);

      // Stars at night / warm sun glow by day
      if (isDark) {
        for (const st of STARS) {
          ctx.fillStyle = `rgba(226,232,240,${st.a})`;
          ctx.beginPath();
          ctx.arc(st.x * W, st.y * H, st.r, 0, Math.PI * 2);
          ctx.fill();
        }
        // Subtle moon
        ctx.fillStyle = 'rgba(241, 245, 249, 0.85)';
        ctx.beginPath();
        ctx.arc(W * 0.78, H * 0.14, 18, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#080e23';
        ctx.beginPath();
        ctx.arc(W * 0.78 + 7, H * 0.14 - 4, 16, 0, Math.PI * 2);
        ctx.fill();
      } else {
        const sun = ctx.createRadialGradient(W * 0.72, horizonY * 0.78, 8, W * 0.72, horizonY * 0.78, 120);
        sun.addColorStop(0, 'rgba(255, 251, 235, 0.96)');
        sun.addColorStop(0.3, 'rgba(253, 224, 71, 0.35)');
        sun.addColorStop(1, 'rgba(253, 224, 71, 0)');
        ctx.fillStyle = sun;
        ctx.fillRect(0, 0, W, horizonY + 10);
      }

      // Distant Indian plateau / hills silhouette shifting gently with curve
      const hillShift = -smoothCurve * W * 0.14;
      ctx.fillStyle = isDark ? '#0b1224' : '#5f7688';
      ctx.beginPath();
      ctx.moveTo(-20, horizonY + 2);
      for (let x = -20; x <= W + 40; x += 48) {
        const t = (x - hillShift) * 0.0055;
        const ridge = Math.sin(t) * 18 + Math.cos(t * 2.3) * 10 + 16;
        ctx.lineTo(x, horizonY - ridge);
      }
      ctx.lineTo(W + 40, horizonY + 4);
      ctx.closePath();
      ctx.fill();

      // -------- GROUND --------
      const ground = ctx.createLinearGradient(0, horizonY, 0, H);
      if (isDark) {
        ground.addColorStop(0, '#0c1322');
        ground.addColorStop(0.28, '#101826');
        ground.addColorStop(1, '#090c14');
      } else {
        ground.addColorStop(0, '#6a7c59');
        ground.addColorStop(0.3, '#536841');
        ground.addColorStop(1, '#364429');
      }
      ctx.fillStyle = ground;
      ctx.fillRect(-16, horizonY, W + 32, H - horizonY + 24);

      // Perspective helper: d ∈ [0.008 (far) .. 1 (camera)]
      const proj = (d: number, trackX: number, height = 0) => {
        const p = Math.pow(d, 1.55); // perspective depth curve
        const y = horizonY + (H - horizonY) * p - height * p * H * 0.55;
        const curveOffset = smoothCurve * (1 - p) * (1 - p) * W * 0.24;
        const x = W * 0.5 + curveOffset + trackX * p * W * 0.34;
        return { x, y, scale: p };
      };

      // -------- BALLAST EMBANKMENT --------
      const embFarL = proj(0.01, -1.75);
      const embFarR = proj(0.01, 2.55);
      const embNearL = proj(1.02, -1.75);
      const embNearR = proj(1.02, 2.55);
      const ballastGrad = ctx.createLinearGradient(0, horizonY, 0, H);
      ballastGrad.addColorStop(0, isDark ? '#181e2c' : '#57534e');
      ballastGrad.addColorStop(1, isDark ? '#1f2636' : '#44403c');
      ctx.fillStyle = ballastGrad;
      ctx.beginPath();
      ctx.moveTo(embFarL.x, embFarL.y);
      ctx.lineTo(embFarR.x, embFarR.y);
      ctx.lineTo(embNearR.x, embNearR.y);
      ctx.lineTo(embNearL.x, embNearL.y);
      ctx.closePath();
      ctx.fill();

      // Subtle alternating ground strips for crisp sensation of speed
      const stripCount = 14;
      for (let i = stripCount; i >= 0; i--) {
        const z0 = ((i + 1 - (scrollZ % 1)) / stripCount);
        const z1 = Math.max(0.01, (i - (scrollZ % 1)) / stripCount);
        if (i % 2 === 0) continue;
        const l0 = proj(z0, -8);
        const r0 = proj(z0, 8);
        const l1 = proj(z1, -8);
        const r1 = proj(z1, 8);
        ctx.fillStyle = isDark ? 'rgba(255,255,255,0.022)' : 'rgba(255,255,255,0.05)';
        ctx.beginPath();
        ctx.moveTo(l1.x, l1.y);
        ctx.lineTo(r1.x, r1.y);
        ctx.lineTo(r0.x, r0.y);
        ctx.lineTo(l0.x, l0.y);
        ctx.closePath();
        ctx.fill();
      }

      // Draw a full track bed with sleepers & twin steel rails centered at `centerX`
      const drawTrack = (centerX: number, halfGauge: number, highlightColor?: string) => {
        // Sleepers
        const sleepers = 26;
        const sleeperOffset = (scrollZ * 2.1) % 1;
        for (let i = sleepers; i >= 1; i--) {
          const d = Math.max(0.01, (i - sleeperOffset) / sleepers);
          const a = proj(d, centerX - halfGauge * 1.48);
          const b = proj(d, centerX + halfGauge * 1.48);
          ctx.strokeStyle = isDark ? '#273043' : '#3a322d';
          ctx.lineWidth = Math.max(1.2, 8.5 * a.scale);
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }

        // Steel rails
        for (const side of [-1, 1]) {
          ctx.beginPath();
          for (let s = 0; s <= 18; s++) {
            const d = 0.01 + (s / 18) * 1.02;
            const p = proj(d, centerX + side * halfGauge);
            if (s === 0) ctx.moveTo(p.x, p.y);
            else ctx.lineTo(p.x, p.y);
          }
          ctx.strokeStyle = highlightColor ?? (isDark ? '#94a3b8' : '#cbd5e1');
          ctx.lineWidth = 3.2;
          ctx.stroke();
        }
      };

      // Main player track + adjacent oncoming track
      drawTrack(1.55, 0.42);
      drawTrack(0, 0.46, isDark ? '#cbd5e1' : '#e2e8f0');

      // Branching junction turnout when approaching a multi-branch station
      if (h.branches.length > 1 && (h.atStation || h.distToNextKm < 14)) {
        const branchDir = activeBranch && activeBranch.turnDeg < -18 ? -1 : 1;
        ctx.beginPath();
        for (let s = 0; s <= 16; s++) {
          const t = s / 16;
          const d = 0.08 + t * 0.62;
          const splitX = branchDir * Math.pow(1 - t, 1.35) * 1.4;
          const p = proj(d, splitX - 0.46);
          if (s === 0) ctx.moveTo(p.x, p.y);
          else ctx.lineTo(p.x, p.y);
        }
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 2.6;
        ctx.stroke();

        ctx.beginPath();
        for (let s = 0; s <= 16; s++) {
          const t = s / 16;
          const d = 0.08 + t * 0.62;
          const splitX = branchDir * Math.pow(1 - t, 1.35) * 1.4;
          const p = proj(d, splitX + 0.46);
          if (s === 0) ctx.moveTo(p.x, p.y);
          else ctx.lineTo(p.x, p.y);
        }
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 2.6;
        ctx.stroke();
      }

      // Twin headlamp beam cone illuminating night rails
      if (isDark) {
        const beamL = proj(0.08, -1.2);
        const beamR = proj(0.08, 1.2);
        const beamGrad = ctx.createLinearGradient(0, H * 0.78, 0, horizonY + 12);
        beamGrad.addColorStop(0, 'rgba(254, 240, 138, 0.22)');
        beamGrad.addColorStop(0.6, 'rgba(254, 240, 138, 0.09)');
        beamGrad.addColorStop(1, 'rgba(254, 240, 138, 0)');
        ctx.fillStyle = beamGrad;
        ctx.beginPath();
        ctx.moveTo(W * 0.34, H);
        ctx.lineTo(beamL.x, beamL.y);
        ctx.lineTo(beamR.x, beamR.y);
        ctx.lineTo(W * 0.66, H);
        ctx.closePath();
        ctx.fill();
      }

      // -------- APPROACHING STATION PLATFORM & YELLOW NAMEBOARD --------
      const showPlatform = h.atStation || h.distToNextKm < 9;
      if (showPlatform) {
        const pDepth = h.atStation ? 0.56 : Math.max(0.08, 0.72 - (h.distToNextKm / 9) * 0.64);
        const platFarL = proj(Math.max(0.03, pDepth - 0.16), -2.4, 0.06);
        const platFarR = proj(Math.max(0.03, pDepth - 0.16), -0.95, 0.06);
        const platNearL = proj(Math.min(0.95, pDepth + 0.18), -2.4, 0.06);
        const platNearR = proj(Math.min(0.95, pDepth + 0.18), -0.95, 0.06);

        // Platform deck
        ctx.fillStyle = isDark ? '#334155' : '#94a3b8';
        ctx.beginPath();
        ctx.moveTo(platFarL.x, platFarL.y);
        ctx.lineTo(platFarR.x, platFarR.y);
        ctx.lineTo(platNearR.x, platNearR.y);
        ctx.lineTo(platNearL.x, platNearL.y);
        ctx.closePath();
        ctx.fill();

        // Yellow safety tactile strip
        ctx.strokeStyle = '#facc15';
        ctx.lineWidth = Math.max(1.5, 4 * platNearR.scale);
        ctx.beginPath();
        ctx.moveTo(platFarR.x, platFarR.y);
        ctx.lineTo(platNearR.x, platNearR.y);
        ctx.stroke();

        // Iconic Indian Railways yellow/black station board (auto-sized to text)
        const boardBase = proj(Math.min(0.75, pDepth + 0.04), -1.65, 0.06);
        const boardTop = proj(Math.min(0.75, pDepth + 0.04), -1.65, 0.25);
        const stName = (h.atStation ? h.currentStationName : h.nextStationName).slice(0, 16);
        const stCode = h.atStation ? h.currentStationCode : h.nextStationCode;
        const nameFontPx = Math.max(8, Math.round(13 * boardBase.scale));
        const codeFontPx = Math.max(6.5, Math.round(9 * boardBase.scale));
        ctx.font = `700 ${nameFontPx}px sans-serif`;
        const measured = ctx.measureText(stName).width;
        const bW = Math.max(54, measured + Math.max(14, 24 * boardBase.scale));
        const bH = Math.max(19, 48 * boardBase.scale);
        // Legs
        ctx.strokeStyle = '#1e293b';
        ctx.lineWidth = Math.max(1.5, 4 * boardBase.scale);
        ctx.beginPath();
        ctx.moveTo(boardBase.x - bW * 0.34, boardBase.y);
        ctx.lineTo(boardBase.x - bW * 0.34, boardTop.y);
        ctx.moveTo(boardBase.x + bW * 0.34, boardBase.y);
        ctx.lineTo(boardBase.x + bW * 0.34, boardTop.y);
        ctx.stroke();
        // Yellow plaque
        ctx.fillStyle = '#facc15';
        ctx.fillRect(boardTop.x - bW / 2, boardTop.y - bH / 2, bW, bH);
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = Math.max(1, 2.5 * boardBase.scale);
        ctx.strokeRect(boardTop.x - bW / 2, boardTop.y - bH / 2, bW, bH);
        // Station text
        ctx.fillStyle = '#090d16';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(stName, boardTop.x, boardTop.y - bH * 0.14);
        ctx.font = `700 ${codeFontPx}px monospace`;
        ctx.fillText(stCode, boardTop.x, boardTop.y + bH * 0.24);
      }

      // -------- ONCOMING AI TRAIN (REAL NEARBY TRAFFIC OR AMBIENT PASS) --------
      const closestTraffic = h.nearbyTraffic[0];
      if (closestTraffic) {
        const dTrain = Math.max(0.08, Math.min(0.92, 1 - closestTraffic.distKm / 26));
        const col = CAT_COLORS[closestTraffic.catKey] ?? CAT_COLORS.express;
        drawOncomingTrain(ctx, proj, dTrain, closestTraffic.trainId, col.body, col.stripe, isDark);
      } else {
        // Periodic passing express on adjacent track so the world always feels alive
        if (ambientTrainZ < 0) {
          ambientTrainTimer -= dt;
          if (ambientTrainTimer <= 0 && Math.abs(h.speedKmh) > 20) {
            ambientTrainZ = 0.04;
            ambientTrainTimer = 8 + (scrollZ % 6);
          }
        } else {
          ambientTrainZ += dt * (0.48 + Math.abs(speedNorm) * 0.55);
          if (ambientTrainZ > 1.05) {
            ambientTrainZ = -1;
          } else {
            drawOncomingTrain(ctx, proj, ambientTrainZ, 'EXP', '#0284c7', '#e0f2fe', isDark);
          }
        }
      }

      // -------- OVERHEAD OHE CATENARY POLES & WIRES --------
      const poleCount = 6;
      const poleOffset = (scrollZ * 0.5) % 1;
      // Overhead contact wire
      ctx.beginPath();
      for (let s = 0; s <= 12; s++) {
        const d = 0.02 + (s / 12) * 0.98;
        const p = proj(d, 0, 0.44);
        if (s === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      }
      ctx.strokeStyle = isDark ? 'rgba(148,163,184,0.35)' : 'rgba(30,41,59,0.45)';
      ctx.lineWidth = 1.4;
      ctx.stroke();

      for (let i = poleCount; i >= 1; i--) {
        const d = Math.max(0.02, (i - poleOffset) / poleCount);
        const lb = proj(d, -1.35, 0);
        const lt = proj(d, -1.35, 0.52);
        const rt = proj(d, 2.45, 0.52);
        const rb = proj(d, 2.45, 0);

        ctx.strokeStyle = isDark ? '#334155' : '#475569';
        ctx.lineWidth = Math.max(1.5, 6 * lb.scale);
        ctx.beginPath();
        ctx.moveTo(lb.x, lb.y);
        ctx.lineTo(lt.x, lt.y);
        ctx.moveTo(rb.x, rb.y);
        ctx.lineTo(rt.x, rt.y);
        ctx.stroke();

        // Cross gantry beam
        ctx.lineWidth = Math.max(1, 3.8 * lb.scale);
        ctx.beginPath();
        ctx.moveTo(lt.x, lt.y);
        ctx.lineTo(rt.x, rt.y);
        ctx.stroke();
      }

      // -------- LIVE 3D KAVACH SIGNAL GANTRY --------
      const sigD = 0.42;
      const sigBase = proj(sigD, 0.85, 0);
      const sigTop = proj(sigD, 0.85, 0.42);
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(sigBase.x, sigBase.y);
      ctx.lineTo(sigTop.x, sigTop.y);
      ctx.stroke();
      // Signal head housing
      ctx.fillStyle = '#090d16';
      ctx.strokeStyle = '#475569';
      ctx.lineWidth = 1.5;
      ctx.fillRect(sigTop.x - 10, sigTop.y - 26, 20, 42);
      ctx.strokeRect(sigTop.x - 10, sigTop.y - 26, 20, 42);
      const lamps: Array<{ y: number; color: string; on: boolean }> = [
        { y: sigTop.y - 16, color: '#ef4444', on: h.signal === 'red' },
        { y: sigTop.y - 5, color: '#facc15', on: h.signal === 'yellow' },
        { y: sigTop.y + 6, color: '#34d399', on: h.signal === 'green' },
      ];
      for (const lp of lamps) {
        if (lp.on) {
          const glow = ctx.createRadialGradient(sigTop.x, lp.y, 1, sigTop.x, lp.y, 26);
          glow.addColorStop(0, lp.color);
          glow.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = glow;
          ctx.beginPath();
          ctx.arc(sigTop.x, lp.y, 26, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = lp.on ? lp.color : '#1f2937';
        ctx.beginPath();
        ctx.arc(sigTop.x, lp.y, 4.2, 0, Math.PI * 2);
        ctx.fill();
      }

      // -------- HIGH-SPEED WIND STREAKS (>100 km/h) --------
      if (Math.abs(h.speedKmh) > 100) {
        const count = Math.round(((Math.abs(h.speedKmh) - 100) / 80) * 18);
        ctx.strokeStyle = isDark ? 'rgba(226,232,240,0.2)' : 'rgba(255,255,255,0.32)';
        ctx.lineWidth = 1.4;
        for (let i = 0; i < count; i++) {
          const angle = ((i * 47 + now * 0.04) % 360) * (Math.PI / 180);
          const r0 = W * 0.14 + ((i * 31 + now * 0.35) % (W * 0.3));
          const r1 = r0 + 28 + Math.abs(speedNorm) * 18;
          ctx.beginPath();
          ctx.moveTo(W * 0.5 + Math.cos(angle) * r0, horizonY + Math.sin(angle) * r0 * 0.65);
          ctx.lineTo(W * 0.5 + Math.cos(angle) * r1, horizonY + Math.sin(angle) * r1 * 0.65);
          ctx.stroke();
        }
      }

      // -------- OPTIONAL RAIN STREAKS --------
      if (rainRef.current) {
        ctx.strokeStyle = isDark ? 'rgba(186, 230, 253, 0.38)' : 'rgba(224, 242, 254, 0.52)';
        ctx.lineWidth = 1.2;
        for (let i = 0; i < 90; i++) {
          const rx = ((i * 97 + now * 0.12) % (W + 120)) - 60;
          const ry = ((i * 73 + now * 0.95) % (H + 80)) - 40;
          ctx.beginPath();
          ctx.moveTo(rx, ry);
          ctx.lineTo(rx - 8, ry + 26);
          ctx.stroke();
        }
      }

      ctx.restore();
      raf = window.requestAnimationFrame(draw);
    };

    raf = window.requestAnimationFrame(draw);
    return () => window.cancelAnimationFrame(raf);
  }, []);

  return <canvas ref={canvasRef} className="pointer-events-none absolute inset-0 h-full w-full" />;
}

function drawOncomingTrain(
  ctx: CanvasRenderingContext2D,
  proj: (d: number, trackX: number, height?: number) => { x: number; y: number; scale: number },
  d: number,
  label: string,
  bodyColor: string,
  stripeColor: string,
  isDark: boolean,
) {
  const base = proj(d, 1.55, 0);
  const w = Math.max(12, 130 * base.scale);
  const h = Math.max(18, 170 * base.scale);
  const x = base.x - w / 2;
  const y = base.y - h;

  // Body
  ctx.fillStyle = bodyColor;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, Math.max(2, 12 * base.scale));
  ctx.fill();
  ctx.strokeStyle = '#05070d';
  ctx.lineWidth = Math.max(1, 2.5 * base.scale);
  ctx.stroke();

  // Stripe & windshield
  ctx.fillStyle = stripeColor;
  ctx.fillRect(x + w * 0.08, y + h * 0.56, w * 0.84, h * 0.12);
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(x + w * 0.14, y + h * 0.16, w * 0.72, h * 0.24);

  // Twin headlights with bloom
  for (const hx of [x + w * 0.28, x + w * 0.72]) {
    const hy = y + h * 0.8;
    const gr = Math.max(6, (isDark ? 42 : 24) * base.scale);
    const glow = ctx.createRadialGradient(hx, hy, 1, hx, hy, gr);
    glow.addColorStop(0, 'rgba(254,249,195,0.95)');
    glow.addColorStop(1, 'rgba(254,249,195,0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(hx, hy, gr, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fef9c3';
    ctx.beginPath();
    ctx.arc(hx, hy, Math.max(1.5, 5 * base.scale), 0, Math.PI * 2);
    ctx.fill();
  }

  if (base.scale > 0.28) {
    ctx.fillStyle = '#090d16';
    ctx.font = `700 ${Math.max(7, Math.round(12 * base.scale))}px monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label.slice(0, 6), base.x, y + h * 0.62);
  }
}
