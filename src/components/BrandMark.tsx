/** Brand mark: a radar-scope tile with a north-pointing train/dart needle. */
export function BrandMark({ className = 'h-9 w-9' }: { className?: string }) {
  return (
    <span className={`relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-[11px] ${className}`}>
      <svg viewBox="0 0 40 40" className="h-full w-full" aria-hidden="true">
        <defs>
          <linearGradient id="brand-mark-grad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#e879f9" />
            <stop offset="0.55" stopColor="#c026d3" />
            <stop offset="1" stopColor="#6d28d9" />
          </linearGradient>
        </defs>
        <rect width="40" height="40" rx="11" fill="url(#brand-mark-grad)" />
        <circle cx="20" cy="21" r="12.5" fill="none" stroke="rgba(255,255,255,0.3)" strokeWidth="1.4" />
        <circle cx="20" cy="21" r="8" fill="none" stroke="rgba(255,255,255,0.22)" strokeWidth="1.4" />
        <path d="M20 9.5 L27.5 29 L20 25.2 L12.5 29 Z" fill="#fff" />
        <circle cx="20" cy="21" r="1.6" fill="#c026d3" />
      </svg>
    </span>
  );
}
