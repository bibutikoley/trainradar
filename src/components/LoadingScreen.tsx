import { RefreshCw } from 'lucide-react';
import { BrandMark } from './BrandMark';

interface LoadingScreenProps {
  stage: string;
  error: string | null;
  onRetry: () => void;
}

const BLIPS = [
  { top: '24%', left: '68%', delay: '0.35s' },
  { top: '58%', left: '79%', delay: '0.9s' },
  { top: '72%', left: '30%', delay: '1.5s' },
  { top: '34%', left: '22%', delay: '2.05s' },
];

export function LoadingScreen({ stage, error, onRetry }: LoadingScreenProps) {
  return (
    <div className="fixed inset-0 z-50 grid place-items-center overflow-hidden bg-[#05070d]">
      <div
        className="pointer-events-none absolute inset-0 opacity-60"
        style={{
          background:
            'radial-gradient(ellipse 70% 55% at 50% 42%, rgba(168,85,247,0.14), transparent 65%), radial-gradient(ellipse 45% 40% at 70% 80%, rgba(232,121,249,0.08), transparent 70%)',
        }}
      />

      {error ? (
        <div className="relative mx-6 w-full max-w-sm rounded-2xl border border-white/10 bg-white/[0.04] p-6 text-center">
          <BrandMark className="mx-auto h-11 w-11" />
          <h1 className="mt-4 font-display text-[18px] font-semibold text-white">Radar failed to start</h1>
          <p className="mt-2 text-[12px] leading-relaxed text-white/50">{error}</p>
          <button
            type="button"
            onClick={onRetry}
            className="mt-4 inline-flex h-9 items-center gap-2 rounded-xl bg-fuchsia-500 px-4 text-[12px] font-semibold text-white transition hover:bg-fuchsia-400"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Try again
          </button>
        </div>
      ) : (
        <div className="relative flex flex-col items-center">
          {/* Radar scope */}
          <div className="relative h-[248px] w-[248px] sm:h-[292px] sm:w-[292px]">
            <div className="absolute inset-0 rounded-full border border-white/[0.09] bg-[radial-gradient(circle,rgba(168,85,247,0.13),rgba(5,7,13,0)_70%)] shadow-[0_0_90px_-20px_rgba(232,121,249,0.35)]" />
            <div className="absolute inset-[16%] rounded-full border border-white/[0.07]" />
            <div className="absolute inset-[33%] rounded-full border border-white/[0.06]" />
            <div className="absolute left-1/2 top-0 h-full w-px -translate-x-1/2 bg-white/[0.05]" />
            <div className="absolute left-0 top-1/2 h-px w-full -translate-y-1/2 bg-white/[0.05]" />
            <div className="radar-sweep" />
            {BLIPS.map((b, i) => (
              <span
                key={i}
                className="radar-blip"
                style={{ top: b.top, left: b.left, animationDelay: b.delay }}
              />
            ))}
            <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
              <BrandMark className="h-14 w-14 shadow-[0_0_44px_rgba(232,121,249,0.55)] sm:h-16 sm:w-16" />
            </div>
          </div>

          <div className="mt-8 text-center">
            <div className="font-display text-[15px] font-bold uppercase tracking-[0.32em] text-white">
              TrainRadar <span className="text-fuchsia-300">India</span>
            </div>
            <div className="mt-2 text-[11px] text-white/40">Every train running across the Indian Railways network</div>
          </div>

          <div className="mt-6 h-1 w-52 overflow-hidden rounded-full bg-white/[0.06]">
            <div className="shimmer h-full w-full rounded-full" />
          </div>
          <div className="mt-3 flex items-center gap-2 font-mono text-[10.5px] text-white/45">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-fuchsia-300" />
            {stage}
          </div>

          <div className="absolute -bottom-20 w-[300px] text-center text-[9.5px] leading-relaxed text-white/25 sm:w-[380px]">
            Timetable data: Indian Railway Data / DataMeet (MIT) · Map © OpenStreetMap contributors
            <br />
            Not affiliated with Indian Railways · Data may be inaccurate · Use at your own risk
          </div>
        </div>
      )}
    </div>
  );
}
